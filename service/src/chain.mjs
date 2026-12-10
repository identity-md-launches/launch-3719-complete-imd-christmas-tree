// The finalized cutoff snapshot: every paid purchase rebuilt from logs, checked against the contract's own
// rolling commitment at the last block before the cutoff, by block hash (EIP-1898, requireCanonical).
import { readFileSync } from 'node:fs';
import { decodeFunctionResult, encodeFunctionData, keccak256, toEventSelector } from 'viem';
import { CUTOFF, projectionDocument, projectionHash, verifySnapshot, winnerCount } from '../../judging/protocol/index.mjs';
import { ensure, fail, lower } from './util.mjs';

export const ABI = JSON.parse(readFileSync(new URL('../../contracts/ImdChristmasTreeV3.json', import.meta.url), 'utf8'));
const BOUGHT = toEventSelector('OrnamentBought(uint16,address,uint8,uint24,string,address)');
const WISHED = toEventSelector('WishSubmitted(uint256,address,string)');
const qty = n => '0x' + BigInt(n).toString(16);
const word = (data, i) => BigInt('0x' + data.slice(2 + 64 * i, 2 + 64 * (i + 1)));
const topicAddress = topic => '0x' + topic.slice(26);

/** Raw bytes of a dynamic ABI value. Text decoding would lose malformed UTF-8 that the commitment covers. */
function dynamicBytes(data, headIndex) {
  const at = Number(word(data, headIndex)) / 32;
  const length = Number(word(data, at));
  const start = 2 + 64 * (at + 1);
  const raw = data.slice(start, start + 2 * length);
  ensure(raw.length === 2 * length, 'log_malformed', 'A purchase log is truncated', 503);
  return Buffer.from(raw, 'hex');
}

export function createChain(config, rpc) {
  const { contract } = config;
  function strip(b) {
    return b && { number: Number(b.number), timestamp: Number(b.timestamp), hash: lower(b.hash), parentHash: lower(b.parentHash) };
  }
  const HASH = /^0x[0-9a-f]{64}$/i, NUM = /^0x[0-9a-f]+$/i;
  const wellFormed = b => (b && NUM.test(b.number ?? '') && NUM.test(b.timestamp ?? '') && HASH.test(b.hash ?? '') && HASH.test(b.parentHash ?? '') ? strip(b) : null);
  /** Block `n` by number, agreed by `agreement` providers of `source`; an answer for another height is unusable. */
  const numbered = async (source, n) => {
    const b = await source.agree('eth_getBlockByNumber', [qty(n), false], b => wellFormed(b) ?? { malformed: true });
    ensure(b && !b.malformed && b.number === n, 'rpc_disagreement', `RPC answered block ${n} with another or malformed block`, 503);
    return b;
  };
  const header = n => numbered(rpc, typeof n === 'string' ? Number(BigInt(n)) : n);

  // Each provider is asked for its own "finalized" block, and its answer is kept with the provider. The height used
  // is the highest one that at least `agreement` providers call finalized; that quorum (every provider finalized at
  // or above it) must agree on the block's hash, and every later header read below it goes to that quorum only, so a
  // block can never be taken from providers that have not finalized it. Providers that finalized the same height
  // with different hashes, or a lagging finalized block that is not on the quorum's chain, stop everything.
  async function finality() {
    const need = rpc.agreement ?? 2;
    const heads = (await rpc.each('eth_getBlockByNumber', ['finalized', false]))
      .map((b, i) => { const h = wellFormed(b); return h && { i, ...h }; }).filter(Boolean);
    if (heads.length < need) fail('rpc_unavailable', `Only ${heads.length} RPC providers reported a finalized block; ${need} are needed`, 503);
    const sameHeight = new Map();
    for (const h of heads) {
      const seen = sameHeight.get(h.number);
      if (seen && seen.hash !== h.hash) fail('rpc_disagreement', `RPC providers finalized different blocks at height ${h.number}`, 503);
      sameHeight.set(h.number, h);
    }
    const height = heads.map(h => h.number).sort((a, b) => b - a)[need - 1];
    const members = heads.filter(h => h.number >= height);
    const quorum = rpc.subset(members.map(h => h.i));
    // Each member's own block at `height`: its finalized answer when that is the height, else its numbered answer.
    const asked = members.some(m => m.number > height) ? await quorum.each('eth_getBlockByNumber', [qty(height), false]) : members.map(() => null);
    const votes = members.map((m, k) => {
      const own = m.number === height ? (({ i, ...b }) => b)(m) : null, byNumber = wellFormed(asked[k]);
      if (own && byNumber && byNumber.hash !== own.hash) fail('rpc_disagreement', `An RPC provider contradicts its own finalized block ${height}`, 503);
      const b = own ?? byNumber;
      return b && b.number === height ? b : null;
    }).filter(Boolean);
    if (new Set(votes.map(b => b.hash)).size > 1) fail('rpc_disagreement', `The finality quorum disagrees on block ${height}`, 503);
    if (votes.length < need) fail('rpc_unavailable', `Only ${votes.length} finalizing RPC providers answered block ${height}; ${need} are needed`, 503);
    const block = votes[0];
    // A provider that finalized less must have finalized a block on the quorum's chain.
    for (const h of [...sameHeight.values()].filter(h => h.number < height)) {
      ensure((await numbered(quorum, h.number)).hash === h.hash, 'rpc_disagreement', `An RPC provider finalized block ${h.number} off the quorum's chain`, 503);
    }
    const at = n => { ensure(n <= block.number, 'cutoff_not_finalized', `Block ${n} is above the finalized block`, 409); return numbered(quorum, n); };
    return { block, quorum, header: at };
  }
  const finalized = async () => (await finality()).block;
  const read = async (functionName, args = [], at = 'latest') => {
    const block = at.startsWith('0x') && at.length === 66 ? { blockHash: at, requireCanonical: true } : at;
    const data = await rpc.agree('eth_call', [{ to: contract, data: encodeFunctionData({ abi: ABI, functionName, args }) }, block]);
    return decodeFunctionResult({ abi: ABI, functionName, data });
  };

  async function verifyDeployment() {
    const { block, quorum } = await finality();
    const code = await quorum.agree('eth_getCode', [contract, qty(block.number)]);
    ensure(keccak256(code) === config.runtimeCodeHash, 'code_mismatch', 'The deployed runtime is not the reviewed contract', 503);
    ensure(Number(BigInt(await rpc.agree('eth_chainId'))) === config.chainId, 'wrong_chain', 'RPC is on another chain', 503);
    ensure(lower(await read('owner', [], block.hash)) === config.owner, 'owner_mismatch', 'Unexpected owner', 503);
    return { block, codeHash: config.runtimeCodeHash };
  }

  /** The adjacent finalized headers either side of the cutoff. */
  async function cutoffHeaders() {
    const { block: top, header: at } = await finality();
    if (top.timestamp < CUTOFF) fail('cutoff_not_finalized', 'The cutoff is not in a finalized block yet', 409, { finalized: top });
    let lo = config.deployBlock, hi = top.number; // ts(lo) < CUTOFF <= ts(hi)
    ensure((await at(lo)).timestamp < CUTOFF, 'deploy_after_cutoff', 'The deployment block is after the cutoff', 500);
    while (hi - lo > 1) {
      const mid = Math.floor((lo + hi) / 2);
      if ((await at(mid)).timestamp < CUTOFF) lo = mid; else hi = mid;
    }
    const [lastBefore, firstAtOrAfter] = [await at(lo), hi === top.number ? top : await at(hi)];
    ensure(firstAtOrAfter.parentHash === lastBefore.hash, 'reorg', 'Cutoff headers are not adjacent', 503);
    return { lastBefore, firstAtOrAfter, finalized: top };
  }

  /** Every purchase up to `to`, paired log by log. A short or reordered answer cannot match the commitment. */
  async function purchases(to) {
    const logs = [];
    let from = config.deployBlock, span = 5000;
    while (from <= to) {
      const end = Math.min(to, from + span - 1);
      try {
        logs.push(...await rpc.request('eth_getLogs', [{ address: contract, topics: [[BOUGHT, WISHED]], fromBlock: qty(from), toBlock: qty(end) }], Array.isArray));
        from = end + 1; span = Math.min(5000, span * 2);
      } catch (error) {
        if (span === 1) throw error;
        span = Math.max(1, Math.floor(span / 4));
      }
    }
    ensure(logs.length % 2 === 0, 'logs_incomplete', 'Purchase and wish logs do not pair up', 503);
    const paid = [];
    for (let i = 0; i < logs.length; i += 2) {
      const [b, w] = [logs[i], logs[i + 1]];
      ensure(!b.removed && !w.removed && b.topics[0] === BOUGHT && w.topics[0] === WISHED && b.transactionHash === w.transactionHash &&
        Number(w.logIndex) === Number(b.logIndex) + 1 && lower(b.address) === contract && lower(w.address) === contract,
      'logs_incomplete', 'Purchase and wish logs do not pair up', 503);
      const wishBytes = dynamicBytes(w.data, 0);
      ensure(topicAddress(b.topics[2]) === topicAddress(w.topics[2]) && dynamicBytes(b.data, 2).equals(wishBytes),
        'logs_incomplete', 'A purchase and its wish disagree', 503);
      paid.push({ id: Number(BigInt(w.topics[1])), buyer: lower(topicAddress(w.topics[2])), slot: Number(BigInt(b.topics[1])), wishBytes,
        transactionHash: b.transactionHash, blockNumber: Number(b.blockNumber) });
    }
    return paid;
  }

  const stateAt = async hash => {
    const names = ['wishCount', 'wishesHash', 'snapshotHash', 'totalGiftContributed', 'rulesHash', 'oracleSigner', 'giftPool', 'settled', 'attemptCount', 'activeAttempt'];
    const values = await Promise.all(names.map(n => read(n, [], hash)));
    return Object.fromEntries(names.map((n, i) => [n, values[i]]));
  };
  async function attemptAt(id, hash) {
    const [starter, startedAt, boundAt, goalId, status] = await read('attempts', [id], hash);
    return { id: Number(id), starter: lower(starter), startedAt: Number(startedAt), boundAt: Number(boundAt), goalId: lower(goalId), status: Number(status) };
  }

  /** Live, finalized state for status and readiness. Throws on failure: callers show "unavailable", never zero. */
  async function status() {
    const { block } = await verifyDeployment();
    const s = await stateAt(block.hash);
    const attempt = s.activeAttempt > 0n ? await attemptAt(s.activeAttempt, block.hash) : null;
    return { block, ...s, salesOpened: await read('salesOpened', [], block.hash), salesOpen: await read('salesOpen', [], block.hash), attempt };
  }

  /** The verified snapshot for the started attempt, or a preview for the next one when none is active. */
  async function snapshot() {
    await verifyDeployment();
    const cut = await cutoffHeaders();
    const [before, now] = [await stateAt(cut.lastBefore.hash), await stateAt(cut.finalized.hash)];
    if (before.wishCount === 0n) fail('no_entries', 'No paid wishes exist, so there is nothing to judge or settle');
    for (const key of ['wishCount', 'wishesHash', 'snapshotHash', 'totalGiftContributed', 'rulesHash', 'oracleSigner']) {
      ensure(before[key] === now[key], 'state_changed', `${key} changed after the cutoff`, 503);
    }
    const attempt = now.activeAttempt > 0n ? await attemptAt(now.activeAttempt, cut.finalized.hash) : null;
    const paid = await purchases(cut.lastBefore.number);
    const bound = attempt && !/^0x0+$/.test(attempt.goalId);
    const fields = {
      chain: String(config.chainId), contract, round: String(config.round), attempt: String(attempt?.id ?? Number(now.attemptCount) + 1),
      snapshot: before.snapshotHash, rules: before.rulesHash, wishes: Number(before.wishCount),
      ...(attempt ? { start: String(attempt.startedAt) } : {}), ...(bound ? { bind: String(attempt.boundAt), goal: attempt.goalId } : {}),
    };
    const evidence = {
      lastBefore: cut.lastBefore, firstAtOrAfter: cut.firstAtOrAfter,
      state: { signer: lower(before.oracleSigner), wishCount: Number(before.wishCount), wishesHash: before.wishesHash,
        snapshotHash: before.snapshotHash, totalGiftContributed: before.totalGiftContributed.toString(), rulesHash: before.rulesHash },
      paidWishes: paid,
    };
    let projection;
    try { projection = verifySnapshot(fields, evidence); }
    catch (error) { fail('snapshot_mismatch', `Rebuilt purchases do not match the contract: ${error.message}`, 503); }
    return { fields, evidence, projection, document: projectionDocument(projection), projectionHash: projectionHash(projection),
      winners: winnerCount(fields.wishes), started: !!attempt, bound: !!bound, attempt, finalized: cut.finalized, settled: now.settled };
  }

  /** Re-reads both cutoff headers. A finalized reorg or a lying provider stops everything that follows. */
  async function assertCanonical(snap) {
    const { header: at } = await finality();
    for (const h of [snap.evidence.lastBefore, snap.evidence.firstAtOrAfter]) {
      let now;
      try { now = await at(h.number); } catch (error) { if (error.code === 'cutoff_not_finalized') fail('reorg', `Block ${h.number} is no longer finalized`, 503); throw error; }
      ensure(now.hash === h.hash, 'reorg', `Block ${h.number} is no longer canonical`, 503);
    }
  }
  return { verifyDeployment, cutoffHeaders, purchases, status, snapshot, assertCanonical, read, header, finalized, attemptAt, rpc };
}
