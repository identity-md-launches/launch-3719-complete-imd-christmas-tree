// TEST ONLY. An in-memory stand-in for the documented IMD routes, so payment and evidence handling can be
// exercised without a service, a fee or an agent. Its "agents", reports and signatures are synthetic and are
// never accepted as production evidence: the production origin, signer and seats are all different.
import { recoverTypedDataAddress } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { decodePaymentSignatureHeader } from '@x402/core/http';
import { encodeReport, TASK_KEYS } from '../../judging/protocol/index.mjs';
import { canon, sha256 } from '../src/util.mjs';
import { TYPES, uuidWord } from '../src/attestation.mjs';

// The pinned production origin, answered by this module's own fetch: no request leaves the process.
export const ORIGIN = 'https://api.imd.fun';
// anvil's public default keys. Local test keys only.
export const payer = privateKeyToAccount('0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d');
export const testSigner = privateKeyToAccount('0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6');

const S = (name, type) => ({ name, type });
const APPROVAL = { QuoteApproval: [S('resource', 'string'), S('requesterScopeHash', 'bytes32'), S('quoteId', 'string'), S('quoteHash', 'bytes32'),
  S('paymentHash', 'bytes32'), S('action', 'string'), S('asset', 'address'), S('amount', 'uint256'), S('payTo', 'address'), S('expiresAt', 'uint256')] };

export function fakeImd({ config, clock = () => Math.floor(Date.now() / 1000), firstId = 1 }) {
  const orders = new Map(), byKey = new Map(), artifacts = new Map(), jobs = new Map(), oracles = new Map();
  const calls = [];
  const state = { orders, artifacts, jobs, oracles, calls, charges: 0, amount: config.payment.maxAmount, hooks: {}, ttl: 600 };
  const reply = (status, data) => new Response(Buffer.isBuffer(data) ? data : JSON.stringify(data), { status });
  const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const pub = o => ({ id: o.id, status: o.status, quote: o.quote });
  let seq = firstId - 1;

  function admit(order) {
    order.status = 'admitted';
    if (order.action === 'goal.start') {
      const jobId = uuid(++seq);
      jobs.set(jobId, { input: order.input, items: [], submissions: [], state: 'executing' });
      order.admission = { action: order.action, result: { kind: 'goal', jobId, submissionKey: order.id, orchestrated: false, items: order.input.items.length, workers: 50 } };
    } else {
      const requestId = uuid(++seq), jobId = uuid(++seq);
      oracles.set(requestId, { id: requestId, jobId, status: 'assessing', input: order.input });
      order.admission = { action: order.action, result: { kind: 'oracle', requestId, jobId } };
    }
  }

  function quote(init, token) {
    if (Buffer.byteLength(init.body) > 16384) return reply(413, { error: 'request_too_large' });
    const { requestKey, action, input } = JSON.parse(init.body);
    const old = byKey.get(requestKey);
    if (old) return old.raw === init.body && old.token === token ? reply(200, { created: false, order: pub(old) }) : reply(409, { error: 'request_key_conflict' });
    const id = uuid(++seq), p = config.payment;
    const q = { v: 1, id, action, policyVersion: 'test', inputHash: sha256(canon(input)), issuedAt: clock(), expiresAt: clock() + state.ttl,
      payment: { network: p.network, asset: p.asset, amount: state.amount, payTo: p.payTo, decimals: 18, scheme: 'exact' },
      terms: { purchase: 'action-admission', resultGuaranteed: false } };
    q.quoteHash = sha256(canon(q));
    const order = { id, status: 'quoted', quote: q, token, raw: init.body, action, input };
    orders.set(id, order); byKey.set(requestKey, order);
    return reply(201, { created: true, order: pub(order) });
  }

  async function submit(order, init, token) {
    const resource = `${ORIGIN}/requests/${order.id}/submit`, scope = sha256(token), q = order.quote;
    const { amount, network, asset, payTo } = q.payment;
    const accept = { scheme: 'exact', network, asset, amount, payTo, maxTimeoutSeconds: 300, extra: { assetTransferMethod: 'permit2' } };
    if (!init.body) return reply(402, { x402Version: 2, resource: { url: resource, description: 'IMD paid request', mimeType: 'application/json' }, accepts: [accept],
      quote: q, requesterScopeHash: scope, resourceUrl: resource, input: order.input });
    if (order.status === 'expired') return reply(410, { error: 'quote_expired' });
    const payment = decodePaymentSignatureHeader(init.headers['PAYMENT-SIGNATURE']);
    const who = await recoverTypedDataAddress({ domain: { name: 'IdentityMD Paid Action', version: '1', chainId: 1 }, primaryType: 'QuoteApproval', types: APPROVAL,
      signature: JSON.parse(init.body).quoteSignature,
      message: { resource, requesterScopeHash: '0x' + scope, quoteId: q.id, quoteHash: '0x' + q.quoteHash, paymentHash: '0x' + sha256(canon(payment)), action: q.action, asset, amount, payTo, expiresAt: q.expiresAt } });
    if (who !== payment.payload.permit2Authorization.from) return reply(400, { error: 'invalid_quote_approval' });
    if (state.hooks.reject) return reply(402, { error: 'payment_rejected', reason: 'insufficient_funds' });
    const wire = init.headers['PAYMENT-SIGNATURE'] + init.body;
    if (order.wire && order.wire !== wire) return reply(409, { error: 'payment_attempt_conflict' });
    if (!order.wire) {
      order.wire = wire; state.charges++;
      order.payment = { status: 'confirmed', paid: true, transactionHash: '0x' + 'cd'.repeat(32) };
      if (state.hold) order.status = 'admission_pending'; else admit(order);
    }
    return reply(200, { status: order.status });
  }

  async function act(method, pathname, searchParams, init, token) {
    let m;
    if (pathname === '/requests/quote') return quote(init, token);
    if ((m = /^\/requests\/([^/]+)(\/submit)?$/.exec(pathname))) {
      const order = orders.get(m[1]);
      if (!order || order.token !== token) return reply(404, { error: 'order_not_found' });
      if (order.status === 'quoted' && order.quote.expiresAt <= clock()) order.status = 'expired';
      return m[2] ? submit(order, init, token) : reply(200, { status: order.status, order: pub(order), payment: order.payment ?? null, admission: order.admission ?? null });
    }
    if ((m = /^\/goals\/([^/]+)$/.exec(pathname))) {
      const j = jobs.get(m[1]);
      if (!j) return reply(404, { error: 'not_found' });
      const accepted = j.items.filter(i => i.state === 'accepted').length;
      return reply(200, { jobId: m[1], state: j.state, objective: j.input.objective, orchestrated: false, items: { total: j.input.items.length, accepted, running: 0, failed: 0, waiting: 50 - accepted } });
    }
    if ((m = /^\/goals\/([^/]+)\/items$/.exec(pathname))) {
      const j = jobs.get(m[1]), size = 20, after = searchParams.get('after');
      const start = after ? j.items.findIndex(i => i.id === after) + 1 : 0, items = j.items.slice(start, start + size);
      return reply(200, { jobId: m[1], items, next: start + size < j.items.length ? items.at(-1).id : null });
    }
    if ((m = /^\/jobs\/([^/]+)\/submissions$/.exec(pathname))) { const s = jobs.get(m[1]).submissions; return reply(200, { jobId: m[1], count: s.length, submissions: s }); }
    if ((m = /^\/artifacts\/(.+)$/.exec(pathname))) return artifacts.has(m[1]) ? reply(200, artifacts.get(m[1])) : reply(404, { error: 'not_found' });
    if ((m = /^\/oracle\/requests\/([^/]+)(\/attestation)?$/.exec(pathname))) {
      const o = oracles.get(m[1]);
      if (!m[2]) return reply(200, { id: o.id, status: o.status, failure: null, members: o.members ?? [] });
      return o.attestation ? reply(200, o.attestation) : reply(404, { error: 'not_attested' });
    }
    return reply(404, { error: 'not_found' });
  }

  /** A hook may answer 'down' (nothing happened) or 'lost' (it happened, the answer did not arrive). */
  state.fetch = async (url, init = {}) => {
    const { pathname, searchParams } = new URL(url);
    const method = init.method ?? 'GET', token = (init.headers?.authorization ?? '').slice(7);
    calls.push({ method, pathname, body: init.body, header: init.headers?.['PAYMENT-SIGNATURE'] });
    const mode = state.hooks[`${method} ${pathname.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/, ':id')}`]?.();
    if (mode === 'down') throw new TypeError('fetch failed');
    const res = await act(method, pathname, searchParams, init, token);
    if (mode === 'lost') throw new TypeError('socket hang up');
    return res;
  };

  /** Synthetic judges: 50 reports from 50 made-up seats, with a retried first attempt for one of them. */
  state.judge = (jobId, fields, score = (judge, wish) => [(wish * 7 + judge) % 41, (wish * 3) % 31, (wish + judge) % 31]) => {
    const job = jobs.get(jobId);
    job.submissions = [];
    job.items = TASK_KEYS.map((key, n) => {
      const scores = Array.from({ length: Number(fields.wishes) }, (_, i) => score(n + 1, i + 1));
      const bytes = Buffer.from(encodeReport(fields, key, scores) + (n % 2 ? '\n' : '')); // some judges end the file with a newline
      const hash = sha256(bytes), id = `item_b01_${String(n + 1).padStart(4, '0')}`, attempt = n === 4 ? 2 : 1;
      artifacts.set(hash, bytes);
      const file = { name: 'result', path: `artifacts/goal/items/${key}/result.json`, hash, mediaType: 'application/json', bytes: bytes.length };
      const result = sha256(`TEST submission ${key} ${hash}`), seat = { tokenId: String(9000 + n), agentId: String(990000 + n) };
      if (attempt === 2) job.submissions.push({ hash: sha256('TEST rejected ' + key), nodeKey: id, attempt: 1, accepted: false, seat, artifacts: [file] });
      job.submissions.push({ hash: result, nodeKey: id, attempt, accepted: true, seat: { ...seat }, artifacts: [{ ...file }] });
      return { id, key, state: 'accepted', attempt, failure: null, result, seat, files: [file] };
    });
    job.state = 'completed';
    return job;
  };

  /**
   * TEST ONLY acceptance-time identity records, built from this stand-in's own submission list. IMD documents no
   * such route, so production uses NO_PROVENANCE_SOURCE and stays pending; these never count as production evidence.
   */
  state.provenance = async ({ jobId }) => {
    const job = jobs.get(jobId);
    return { status: 'verified', records: job.submissions.filter(x => x.accepted).map(x => ({ submission: x.hash, jobId, itemId: x.nodeKey, attempt: x.attempt,
      artifactSha256: x.artifacts[0].hash, seat: { ...x.seat }, acceptedAt: clock(), source: 'TEST-ONLY stand-in, not production evidence' })) };
  };

  /** Signs with a LOCAL TEST KEY in the documented attestation shape. */
  state.attest = async (requestId, { answer, questionHash, blockHash, contract, issuedAt, change = {}, key = testSigner }) => {
    const o = oracles.get(requestId), { window } = o.input;
    const message = { requestId: uuidWord(requestId), chainId: 1, questionHash, answerType: 'bytes32[]', answer, figure: '0', fromBlock: window.fromBlock, toBlock: window.toBlock,
      blockHash, panelJobId: uuidWord(o.jobId), panelSize: 75, quorum: 50, agreed: 61, issuedAt, expiresAt: issuedAt + 86400, ...change };
    const domain = { name: 'IdentityMD Oracle', version: '2', chainId: 1, verifyingContract: contract };
    const signature = await key.signTypedData({ domain, types: TYPES, primaryType: 'OracleAttestation', message: { ...message, answerType: 5 } });
    o.status = 'attested';
    o.members = Array.from({ length: message.panelSize }, (_, n) => ({ ok: true, tokenId: String(5000 + n), wallet: '0x' + String(n).padStart(40, '0') }));
    o.attestation = { requestId, domain, types: TYPES, primaryType: 'OracleAttestation', message, signature, signer: key.address.toLowerCase(), attestedAt: 'TEST' };
    return o.attestation;
  };
  return state;
}

/** What a requester's wallet does: signs the payment, then the approval of that exact payment. */
export async function pay(judging, id, fee, account = payer, { submit = true } = {}) {
  const strip = t => { const { EIP712Domain, ...types } = t.types; return { ...t, types }; };
  const a = await judging.approve(id, { payer: account.address, fee });
  const b = await judging.signPayment(id, { signature: await account.signTypedData(strip(a.paymentTypedData)) });
  const quoteSignature = await account.signTypedData(strip(b.approvalTypedData));
  return submit ? judging.submit(id, { quoteSignature }) : { quoteSignature };
}
