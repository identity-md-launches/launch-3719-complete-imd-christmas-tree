// Signed results, checked in full before anyone is shown a settlement transaction.
import { decodeErrorResult, encodeFunctionData, recoverTypedDataAddress } from 'viem';
import { encodeAnswer, failureWords, questionHash } from '../../judging/protocol/index.mjs';
import { ABI } from './chain.mjs';
import { ensure, lower } from './util.mjs';

const F = (name, type) => ({ name, type });
export const TYPES = { OracleAttestation: [F('requestId', 'bytes32'), F('chainId', 'uint256'), F('questionHash', 'bytes32'), F('answerType', 'uint8'), F('answer', 'bytes'),
  F('figure', 'uint256'), F('fromBlock', 'uint64'), F('toBlock', 'uint64'), F('blockHash', 'bytes32'), F('panelJobId', 'bytes32'), F('panelSize', 'uint16'),
  F('quorum', 'uint16'), F('agreed', 'uint16'), F('issuedAt', 'uint64'), F('expiresAt', 'uint64')] };
export const uuidWord = uuid => '0x' + uuid.replaceAll('-', '').toLowerCase().padEnd(64, '0');

/**
 * Checks signer, domain, question, window, panel numbers, times, request and answer.
 * `expected` is our own recomputed answer, or null when the Goal ended unusable and only a failure may pass.
 */
export async function verifyAttestation(raw, { snapshot, window, request, expected, now }) {
  const { fields, evidence } = snapshot;
  const { message: m, domain: d, signature, signer } = raw;
  const ok = (value, code, text) => ensure(value, code, text, 409);
  ok(raw.primaryType === 'OracleAttestation' && JSON.stringify(raw.types?.OracleAttestation) === JSON.stringify(TYPES.OracleAttestation), 'attestation_types', 'Unexpected attestation type');
  ok(d.name === 'IdentityMD Oracle' && d.version === '2' && Number(d.chainId) === Number(fields.chain) && lower(d.verifyingContract) === fields.contract, 'attestation_domain', 'The attestation is for another contract, chain or version');
  ok(m.answerType === 'bytes32[]' || m.answerType === 5, 'attestation_answer_type', 'The answer is not a bytes32 list');
  const message = { ...m, answerType: 5 };
  let who = null;
  try { who = lower(await recoverTypedDataAddress({ domain: { ...d, chainId: Number(d.chainId) }, types: TYPES, primaryType: 'OracleAttestation', message, signature })); } catch { /* reported below */ }
  ok(who === evidence.state.signer && lower(signer) === who, 'attestation_signer', 'The signature is not from the signer frozen in the contract');
  ok(lower(m.requestId) === uuidWord(request.requestId) && lower(m.panelJobId) === uuidWord(request.jobId), 'attestation_request', 'The attestation belongs to another request');
  ok(m.fromBlock === window.fromBlock && m.toBlock === window.toBlock && lower(m.blockHash) === evidence.lastBefore.hash, 'attestation_window', 'The attestation covers another block window');
  ok(lower(m.questionHash) === questionHash(fields, window), 'attestation_question', 'The attestation answers another question');
  ok(Number(m.chainId) === Number(fields.chain) && m.panelSize >= 50 && m.panelSize <= 100 && m.quorum >= 50 && m.agreed >= m.quorum && m.agreed <= m.panelSize && m.agreed * 2 > m.panelSize, 'attestation_panel', 'The panel numbers are below the frozen minimums');
  ok(m.issuedAt >= Number(fields.bind) && m.issuedAt <= now, 'attestation_time', 'The attestation was not signed after the Goal was bound');
  ok(m.expiresAt >= now, 'attestation_expired', 'The attestation has expired. Request a new one; the verdict does not change.');
  const failure = encodeAnswer(failureWords(fields.wishes), fields.wishes);
  const answer = lower(m.answer);
  if (answer === failure) {
    ok(!expected, 'verdict_conflict', 'The panel signed a failure, but 50 valid reports exist. Nothing is proposed.');
    return { outcome: 'failure', message };
  }
  ok(expected && answer === lower(expected), 'verdict_conflict', 'The signed answer differs from the ranking recomputed from the reports. Nothing is proposed.');
  return { outcome: 'verdict', message };
}

export async function simulateSettlement(chain, config, message, signature) {
  const data = encodeFunctionData({ abi: ABI, functionName: 'settle', args: [message, signature] });
  try { await chain.rpc.request('eth_call', [{ from: config.owner, to: config.contract, data }, 'latest']); }
  catch (error) {
    let name = error.message;
    try { name = decodeErrorResult({ abi: ABI, data: error.detail?.data }).errorName; } catch { /* keep the RPC message */ }
    ensure(false, 'settlement_reverts', `Settlement would revert: ${name}`, 409);
  }
  return { chainId: config.chainId, to: config.contract, value: '0x0', data, description: 'settle(attestation, signature). Anyone may send it. Review it in your wallet.' };
}
