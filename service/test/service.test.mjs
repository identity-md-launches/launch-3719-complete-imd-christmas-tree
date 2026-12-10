// Runs against the in-memory stand-in in fake-imd.mjs. Nothing here contacts IMD, a chain or a wallet.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, statSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fixture } from '../../judging/aggregate/fixture.mjs';
import { buildGoal, CUTOFF, encodeAnswer, failureWords, frozenRulesHash, goalUuidToHex, projectionDocument, projectionHash, questionHash, verifySnapshot } from '../../judging/protocol/index.mjs';
import { verifyAttestation } from '../src/attestation.mjs';
import { envelope, goalEnvelope, LIMITS, oracleEnvelope } from '../src/envelope.mjs';
import { createImd } from '../src/imd.mjs';
import { createJudging } from '../src/judging.mjs';
import { createChain } from '../src/chain.mjs';
import { NO_PROVENANCE_SOURCE } from '../src/evidence.mjs';
import { FIXED_GATES } from '../src/readiness.mjs';
import { readFileSync } from 'node:fs';
import { createRpc } from '../src/rpc.mjs';
import { createApi } from '../src/server.mjs';
import { openStore } from '../src/store.mjs';
import { loadConfig } from '../src/util.mjs';
import { fakeImd, ORIGIN, pay, payer, testSigner } from './fake-imd.mjs';

const KEY = '0b6f8f5e-4a7c-4d1e-9b2a-3c5d7e9f1a2b';
const HASH = '0x' + 'ab'.repeat(32);
const code = expected => error => { assert.equal(error.code, expected, error.message); return true; };
const START = 1798762000;

// A synthetic snapshot from the aggregator's own fixture. The fork test covers the real chain adapter.
function world({ wishes = 11, path } = {}) {
  const f = fixture(wishes);
  const { goal, bind, start, ...base } = f.fields;
  const config = { ...loadConfig({}), contract: base.contract, publicOrigin: 'https://judging.test.invalid', paidActionsEnabled: true, apiOrigin: ORIGIN,
    deployBlock: Math.max(1, Number(f.snapshot.lastBefore.number) - 100) };
  const w = { time: START + 600, config };
  const evidence = { ...f.snapshot, paidWishes: f.snapshot.paidWishes.map(({ wishBytesHex, ...p }) => ({ ...p, wishBytes: Buffer.from(wishBytesHex, 'hex') })) };
  w.attempt = { id: 2, startedAt: START, boundAt: 0, goalId: '0x' + '00'.repeat(16), status: 1 };
  w.canonical = () => {};
  w.chain = {
    async snapshot() {
      const bound = !/^0x0+$/.test(w.attempt.goalId);
      const fields = { ...base, start: String(w.attempt.startedAt), ...(bound ? { goal: w.attempt.goalId, bind: String(w.attempt.boundAt) } : {}) };
      const projection = verifySnapshot(fields, evidence);
      return { fields, evidence, projection, document: projectionDocument(projection), projectionHash: projectionHash(projection), started: true, bound, attempt: w.attempt, settled: false };
    },
    async assertCanonical() { w.canonical(); },
    rpc: { request: async () => '0x' },
  };
  w.fake = fakeImd({ config, clock: () => w.time });
  w.store = openStore(path);
  w.provenance = (...a) => w.fake.provenance(...a); // TEST ONLY; production has no source and stays pending
  w.boot = () => { w.judging = createJudging({ config, chain: w.chain, imd: createImd(ORIGIN, { fetch: w.fake.fetch }), store: w.store, now: () => w.time, provenance: w.provenance }); };
  w.boot();
  w.bind = jobId => { w.attempt = { ...w.attempt, goalId: goalUuidToHex(jobId), boundAt: w.time }; };
  return w;
}
async function admitted(w) {
  const r = await w.judging.request();
  const done = await pay(w.judging, r.id, r.fee);
  assert.equal(done.status, 'admitted');
  return done;
}

test('Generator: exactly 50 tasks, whole body measured in UTF-8 with requestKey', () => {
  const { input, body, bytes } = goalEnvelope(KEY, `https://judging.test.invalid/v1/projections/${'ab'.repeat(32)}.json`, HASH);
  assert.equal(new Set(input.items.map(i => i.key)).size, 50);
  assert.equal(Buffer.byteLength(body), bytes);
  assert.deepEqual(JSON.parse(body), { requestKey: KEY, action: 'goal.start', input });
  assert.ok(bytes < 5000, String(bytes));
  // the longest projection URL the protocol accepts still fits with every task present
  const longest = 'https://a.test/' + 'x'.repeat(512 - 'https://a.test/'.length);
  const big = goalEnvelope(KEY, longest, HASH);
  assert.ok(big.bytes < LIMITS.bodyBytes); assert.equal(big.input.items.length, 50);
});

test('Size boundary: 16,384 bytes passes, one more is refused, multibyte text counts as bytes', () => {
  const base = Buffer.byteLength(JSON.stringify({ requestKey: KEY, action: 'goal.start', input: { t: '' } }));
  const fit = (fill, target) => {
    const size = Buffer.byteLength(fill), n = Math.floor((target - base) / size);
    return { t: fill.repeat(n) + 'x'.repeat(target - base - n * size) };
  };
  for (const fill of ['a', '🎄', 'é']) {
    assert.equal(envelope(KEY, 'goal.start', fit(fill, 16384)).bytes, 16384);
    assert.throws(() => envelope(KEY, 'goal.start', fit(fill, 16385)), code('envelope_too_large'));
  }
  // the same body without its requestKey would have fitted: the key is part of the measure
  const input = fit('a', 16385), length = input.t.length;
  assert.ok(Buffer.byteLength(JSON.stringify({ action: 'goal.start', input })) < 16384);
  assert.throws(() => envelope(KEY, 'goal.start', input), code('envelope_too_large'));
  assert.equal(input.t.length, length, 'never shortened');
  assert.throws(() => envelope('not-a-uuid', 'goal.start', {}), code('invalid_request_key'));
});

test('Oracle body: separate 75-seat panel, quorum 50, within the limit', () => {
  const { input, bytes } = oracleEnvelope(KEY, fixture().fields, { fromBlock: 26599026, toBlock: 26750000 });
  assert.deepEqual([input.panelSize, input.quorum, input.evidence, input.answerType], [75, 50, 'panel', 'bytes32[]']);
  assert.ok(bytes <= LIMITS.bodyBytes);
});

test('Fee shown, exact approval, one charge per step, bind proposal, 50 reports, verified verdict', async () => {
  const w = world();
  const first = await w.judging.request();
  assert.equal(first.status, 'quoted'); assert.equal(first.fee.display, '0.5 IMD'); assert.equal(w.fake.charges, 0);
  assert.ok(!JSON.stringify(first).includes(w.store.get(first.id).token), 'the order token never leaves the service');
  await assert.rejects(w.judging.approve(first.id, { payer: payer.address, fee: { ...first.fee, amount: '1' } }), code('fee_not_approved'));
  await assert.rejects(w.judging.approve(first.id, { payer: payer.address }), code('fee_not_approved'));
  const done = await pay(w.judging, first.id, first.fee);
  assert.equal(done.status, 'admitted'); assert.equal(w.fake.charges, 1);
  assert.equal(done.ownerTransaction.functionName, 'bindGoal');
  assert.equal((await w.judging.request()).id, first.id, 'asking again returns the same job');
  w.bind(done.jobId);
  assert.equal((await w.judging.request()).status, 'judging');
  const { fields } = await w.chain.snapshot();
  w.fake.judge(done.jobId, fields);
  const found = await w.judging.results();
  assert.equal(found.status, 'complete', found.reason); assert.equal(found.result.reports.length, 50); assert.equal(found.result.winners.length, 10);
  assert.equal(w.store.blob(found.packageSha256).kind, 'results');
  const oracle = await w.judging.request();
  assert.equal(oracle.step, 'oracle'); assert.equal(oracle.fee.display, '0.5 IMD');
  const asked = await pay(w.judging, oracle.id, oracle.fee);
  assert.equal(w.fake.charges, 2);
  await assert.rejects(w.judging.settlement(), code('verdict_pending'));

  const snap = await w.chain.snapshot(), { window } = w.store.get(oracle.id);
  const sign = extra => w.fake.attest(asked.oracleRequestId, { answer: found.result.answer, questionHash: questionHash(snap.fields, window), blockHash: snap.evidence.lastBefore.hash, contract: fields.contract, issuedAt: w.time, ...extra });
  snap.evidence.state.signer = testSigner.address.toLowerCase(); // the fixture's frozen signer is synthetic
  const verify = raw => verifyAttestation(raw, { snapshot: snap, window, request: { requestId: asked.oracleRequestId, jobId: asked.jobId }, expected: found.result.answer, now: w.time });
  const good = await sign();
  assert.equal((await verify(good)).outcome, 'verdict');
  // tampering and replay
  const refused = [
    ['attestation_signer', { ...good, message: { ...good.message, agreed: 75 } }],
    ['attestation_signer', await sign({ key: payer })],
    ['attestation_domain', await sign({ contract: '0x' + '99'.repeat(20) })],
    ['attestation_question', await sign({ questionHash: HASH })],
    ['attestation_request', await sign({ change: { requestId: HASH } })],
    ['attestation_panel', await sign({ change: { agreed: 49 } })],
    ['attestation_panel', await sign({ change: { panelSize: 100, quorum: 50, agreed: 50 } })],
    ['attestation_window', await sign({ change: { blockHash: HASH } })],
    ['attestation_time', await sign({ issuedAt: w.time - 90000 })],
    ['attestation_expired', await sign({ change: { expiresAt: w.time - 1 } })],
    ['verdict_conflict', await sign({ answer: encodeAnswer([...found.result.words].reverse(), fields.wishes) })],
    ['verdict_conflict', await sign({ answer: encodeAnswer(failureWords(fields.wishes), fields.wishes) })],
  ];
  for (const [expected, raw] of refused) await assert.rejects(verify(raw), code(expected));
  assert.ok(w.store.verifyJournal());
});

test('Two visitors at once get one order and one charge', async () => {
  const w = world();
  const views = await Promise.all(Array.from({ length: 8 }, () => w.judging.request()));
  assert.equal(new Set(views.map(v => v.id)).size, 1); assert.equal(w.fake.orders.size, 1);
  const { quoteSignature } = await pay(w.judging, views[0].id, views[0].fee, payer, { submit: false });
  const out = await Promise.all(Array.from({ length: 5 }, () => w.judging.submit(views[0].id, { quoteSignature })));
  assert.ok(out.every(o => o.status === 'admitted' && o.jobId === out[0].jobId)); assert.equal(w.fake.charges, 1);
});

test('Lost quote answer: the same key and bytes return the same order', async () => {
  const w = world(); let n = 0;
  w.fake.hooks['POST /requests/quote'] = () => (n++ === 0 ? 'lost' : undefined);
  await assert.rejects(w.judging.request(), code('imd_unreachable'));
  assert.equal((await w.judging.request()).status, 'quoted');
  const quotes = w.fake.calls.filter(c => c.pathname === '/requests/quote');
  assert.equal(quotes.length, 2); assert.equal(quotes[0].body, quotes[1].body); assert.equal(w.fake.orders.size, 1);
});

test('Lost payment answer, then a crash: recovery reconciles with no second signature or charge', async () => {
  const path = join(mkdtempSync(join(tmpdir(), 'imd-tree-')), 'journal.db');
  const w = world({ path });
  assert.equal(statSync(path).mode & 0o777, 0o600);
  const r = await w.judging.request();
  let down = true, n = 0;
  w.fake.hooks['POST /requests/:id/submit'] = () => (n++ === 1 ? 'lost' : undefined); // the first call is the challenge
  w.fake.hooks['GET /requests/:id'] = () => (down ? 'down' : undefined);
  const unknown = await pay(w.judging, r.id, r.fee);
  assert.equal(unknown.status, 'submitting'); assert.equal(unknown.problem.unknownOutcome, true); assert.equal(w.fake.charges, 1);
  await assert.rejects(w.judging.request(), code('imd_unreachable')); // an unknown outcome blocks a new order
  assert.equal(w.fake.orders.size, 1);
  w.store.close(); w.store = openStore(path); w.boot(); down = false;
  assert.deepEqual((await w.judging.recover()).map(x => x.status), ['admitted']);
  assert.equal(w.fake.charges, 1); assert.ok(w.store.verifyJournal());
});

test('Payment never reached IMD: the identical bytes are sent again', async () => {
  const w = world(), r = await w.judging.request(); let n = 0;
  w.fake.hooks['POST /requests/:id/submit'] = () => (n++ === 1 ? 'down' : undefined);
  assert.equal((await pay(w.judging, r.id, r.fee)).status, 'submitting'); assert.equal(w.fake.charges, 0);
  assert.equal((await w.judging.get(r.id)).status, 'admitted'); assert.equal(w.fake.charges, 1);
  const sent = w.fake.calls.filter(c => c.header);
  assert.equal(sent.length, 2); assert.equal(sent[0].header, sent[1].header); assert.equal(sent[0].body, sent[1].body);
});

test('Expiry, rejection, pending admission and fee limits', async () => {
  const w = world(), r = await w.judging.request();
  w.time += 601;
  const next = await w.judging.request();
  assert.notEqual(next.id, r.id); assert.notEqual(next.requestKey, r.requestKey); assert.equal(next.status, 'quoted');
  w.fake.hooks.reject = true;
  assert.equal((await pay(w.judging, next.id, next.fee)).status, 'payment_rejected'); assert.equal(w.fake.charges, 0);
  assert.equal((await w.judging.request()).id, next.id, 'a rejected payment holds its place until IMD expires the order');
  w.fake.hooks.reject = false; w.time += 601; w.fake.hold = true;
  const third = await w.judging.request();
  assert.equal((await pay(w.judging, third.id, third.fee)).status, 'processing');
  w.time += 5000;
  assert.equal((await w.judging.get(third.id)).status, 'processing', 'paid but not admitted is never expired here');
  const dear = world(); dear.fake.amount = '500000000000000001';
  await assert.rejects(dear.judging.request(), code('fee_over_limit'));
  const late = world(); late.time = START + 2701;
  await assert.rejects(late.judging.request(), code('bind_window_too_short')); assert.equal(late.fake.orders.size, 0);
});

test('Paid actions are off by default, and a changed attempt stops a payment', async () => {
  assert.equal(loadConfig({}).paidActionsEnabled, false);
  const w = world(); w.config.paidActionsEnabled = false;
  const r = await w.judging.request();
  await assert.rejects(w.judging.approve(r.id, { payer: payer.address, fee: r.fee }), code('paid_actions_disabled'));
  w.config.paidActionsEnabled = true;
  const { quoteSignature } = await pay(w.judging, r.id, r.fee, payer, { submit: false });
  w.attempt = { ...w.attempt, startedAt: START + 1 };
  await assert.rejects(w.judging.submit(r.id, { quoteSignature }), code('attempt_changed')); assert.equal(w.fake.charges, 0);
});

test('Evidence: duplicates, swapped files, wrong versions and altered reports are refused; outages stay pending', async () => {
  const w = world(), done = await admitted(w); w.bind(done.jobId);
  const { fields } = await w.chain.snapshot();
  const attempt = async change => { change(w.fake.judge(done.jobId, fields)); return w.judging.results(); };
  const sub = (j, i) => j.submissions.find(s => s.nodeKey === j.items[i].id && s.accepted);
  const bad = [
    [j => { j.items[1].seat = sub(j, 1).seat = { ...j.items[0].seat }; }, /Duplicate seat/],
    [j => { j.items[1].seat = sub(j, 1).seat = { tokenId: '1', agentId: j.items[0].seat.agentId }; }, /Duplicate agent/],
    [j => { j.items[1].seat = { tokenId: '1', agentId: '2' }; }, /different agents/],
    [j => { j.items[1].result = '0'.repeat(64); }, /accepted version/],
    [j => { j.items[4].attempt = 1; }, /accepted version/],
    [j => { j.items[1].files = j.items[2].files; }, /different report files/],
    [j => { j.submissions.push({ ...j.submissions[0] }); }, /2 accepted submissions/],
    [j => { j.items[1].files = sub(j, 1).artifacts = j.items[2].files; }, /envelope mismatch/],
    [j => { w.fake.artifacts.set(j.items[1].files[0].hash, Buffer.from('{}')); }, /does not hash/],
  ];
  for (const [change, reason] of bad) { const r = await attempt(change); assert.equal(r.status, 'unusable'); assert.match(r.reason, reason); }
  assert.equal((await attempt(j => { j.items.pop(); j.state = 'executing'; })).status, 'pending');
  assert.equal((await attempt(j => { j.items.pop(); })).status, 'unusable');
  w.fake.hooks['GET /jobs/:id/submissions'] = () => 'down';
  await assert.rejects(attempt(() => {}), code('imd_unreachable'));
  delete w.fake.hooks['GET /jobs/:id/submissions'];
  // a report file or page that is briefly missing is an outage, not a failed Goal
  await assert.rejects(attempt(j => { w.fake.artifacts.delete(j.items[7].files[0].hash); }), code('imd_refused'));
  w.fake.hooks['GET /goals/:id/items'] = () => 'down';
  await assert.rejects(attempt(() => {}), code('imd_unreachable'));
});

test('A reorged cutoff stops results, and an unknown bound Goal is never trusted', async () => {
  const w = world(), done = await admitted(w); w.bind(done.jobId);
  w.fake.judge(done.jobId, (await w.chain.snapshot()).fields);
  w.canonical = () => { throw Object.assign(new Error('reorg'), { code: 'reorg' }); };
  await assert.rejects(w.judging.results(), code('reorg'));
  w.canonical = () => {}; w.bind('00000000-0000-4000-8000-00000000beef');
  await assert.rejects(w.judging.results(), code('goal_unknown'));
});

test('RPC: disagreement and outage fail closed; a lagging provider abstains', async () => {
  const answers = { a: '0x1', b: '0x1', c: '0x2', n: null };
  const get = async url => { const k = new URL(url).hostname; if (k === 'down') throw new Error('offline'); return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: answers[k] })); };
  const rpc = (...u) => createRpc(u.map(x => `http://${x}/`), { agreement: 2, fetch: get });
  assert.equal(await rpc('a', 'b', 'down').agree('m'), '0x1'); assert.equal(await rpc('a', 'b', 'n').agree('m'), '0x1');
  await assert.rejects(rpc('a', 'b', 'c').agree('m'), code('rpc_disagreement')); await assert.rejects(rpc('a', 'down').agree('m'), code('rpc_disagreement'));
  await assert.rejects(rpc('down', 'down').agree('m'), code('rpc_unavailable')); await assert.rejects(rpc('down').request('m'), code('rpc_unavailable'));
});

test('HTTP: closed fees, origin checks, immutable projection, no secrets, body limit', async () => {
  const w = world(); w.config.paidActionsEnabled = false;
  const server = createApi({ config: w.config, chain: { status: async () => { throw new Error('x'); } }, judging: w.judging, store: w.store, readiness: async () => ({ ready: false }) }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const call = (method, path, { body, origin } = {}) => new Promise((resolve, reject) => {
    const req = httpRequest({ port: server.address().port, method, path, headers: origin ? { origin } : {} }, res => {
      const c = []; res.on('data', d => c.push(d)); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(c).toString() }));
    });
    req.on('error', reject); req.end(body);
  });
  const site = 'https://christmastree.imd.site';
  const made = await call('POST', '/v1/judging-requests', { origin: site });
  assert.equal(made.status, 200); const r = JSON.parse(made.text);
  assert.ok(!made.text.includes(w.store.get(r.id).token)); assert.equal(made.headers['access-control-allow-origin'], site);
  assert.equal((await call('POST', '/v1/judging-requests', { origin: 'https://evil.example' })).status, 403);
  assert.equal((await call('POST', `/v1/judging-requests/${r.id}/approve`, { body: JSON.stringify({ payer: payer.address, fee: r.fee }) })).status, 403);
  assert.equal((await call('POST', `/v1/judging-requests/${r.id}/approve`, { body: 'x'.repeat(20000) })).status, 413);
  assert.equal((await call('GET', '/v1/status')).status, 500); assert.equal((await call('GET', '/v1/nope')).status, 404);
  const snap = await w.chain.snapshot(), p = await call('GET', `/v1/projections/${snap.projectionHash.slice(2)}.json`);
  assert.equal(p.text, snap.document); assert.match(p.headers['cache-control'], /immutable/);
  assert.ok(!/buyer|slot|author/.test(p.text), 'judges see IDs and text only');
  assert.deepEqual(buildGoal(w.store.get(r.id).projectionUrl, snap.projectionHash), w.store.get(r.id).input);
  assert.equal(snap.fields.rules, frozenRulesHash(snap.evidence.state.signer));
  server.closeAllConnections(); server.close();
});

test('Recovery never resends while paid actions are off, the attempt changed or the bind window is short', async () => {
  const dropped = async (ttl = 600) => {
    const w = world(); w.fake.ttl = ttl;
    const r = await w.judging.request(); let n = 0;
    w.fake.hooks['POST /requests/:id/submit'] = () => (n++ === 1 ? 'down' : undefined); // the first signed submit never arrives
    assert.equal((await pay(w.judging, r.id, r.fee)).status, 'submitting'); assert.equal(w.fake.charges, 0);
    return { w, r };
  };
  const signed = w => w.fake.calls.filter(c => c.header).length;
  // 1. restarted with the paid-actions switch off: status reads and start-up recovery stay read-only
  const a = await dropped(); a.w.config.paidActionsEnabled = false; a.w.boot();
  assert.deepEqual((await a.w.judging.recover()).map(x => x.status), ['submitting']);
  assert.equal((await a.w.judging.get(a.r.id)).status, 'submitting');
  assert.equal(a.w.fake.charges, 0); assert.equal(signed(a.w), 1);
  assert.equal(a.w.store.get(a.r.id).problem.held, 'paid_actions_disabled');
  assert.equal((await a.w.judging.request()).id, a.r.id, 'the uncertain order holds its place');
  a.w.config.paidActionsEnabled = true;
  assert.deepEqual((await a.w.judging.recover()).map(x => x.status), ['admitted']); assert.equal(a.w.fake.charges, 1, 'resent once the checks pass');
  // 2. the onchain attempt moved on
  const b = await dropped(); b.w.attempt = { ...b.w.attempt, startedAt: START + 1 };
  assert.deepEqual((await b.w.judging.recover()).map(x => x.status), ['submitting']); assert.equal(b.w.fake.charges, 0);
  assert.equal(b.w.store.get(b.r.id).problem.held, 'attempt_changed');
  // 3. too little of the bind window left
  const c = await dropped(10_000); c.w.time = START + 2701;
  assert.deepEqual((await c.w.judging.recover()).map(x => x.status), ['submitting']); assert.equal(c.w.fake.charges, 0);
  assert.equal(c.w.store.get(c.r.id).problem.held, 'bind_window_too_short');
  // 4. chain verification fails
  const d = await dropped(); d.w.canonical = () => { throw Object.assign(new Error('reorg'), { code: 'reorg' }); };
  assert.deepEqual((await d.w.judging.recover()).map(x => x.status), ['submitting']); assert.equal(d.w.fake.charges, 0);
  assert.match(d.w.store.get(d.r.id).problem.held, /chain_unverified: reorg/);
});

test('Cutoff snapshot needs the quorum to call the block finalized', async () => {
  const ts = n => CUTOFF + (n - 104) * 12; // block 104 is the first at or after the cutoff
  const blocks = n => ({ number: '0x' + n.toString(16), timestamp: '0x' + ts(n).toString(16), hash: '0x' + n.toString(16).padStart(64, '0'), parentHash: '0x' + (n - 1).toString(16).padStart(64, '0') });
  const run = async fin => {
    const trace = [];
    const fetch = async (url, init) => {
      const host = new URL(url).hostname, { method, params } = JSON.parse(init.body);
      trace.push([host, params[0]]);
      const tag = params[0] === 'finalized' ? fin[host] : Number(params[0]);
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: method === 'eth_getBlockByNumber' ? blocks(tag) : null }));
    };
    const chain = createChain({ deployBlock: 100, contract: '0x' + '11'.repeat(20) }, createRpc(['http://a/', 'http://b/'], { agreement: 2, fetch }));
    return { trace, out: chain.cutoffHeaders() };
  };
  const lagging = await run({ a: 105, b: 102 });
  await assert.rejects(lagging.out, code('cutoff_not_finalized'));
  assert.deepEqual(lagging.trace.filter(([, t]) => t === 'finalized').map(([h]) => h).sort(), ['a', 'b'], 'every provider is asked for its own finalized tag');
  const both = await run({ a: 105, b: 104 });
  const got = await both.out;
  assert.equal(got.finalized.number, 104); assert.equal(got.firstAtOrAfter.number, 104); assert.equal(got.lastBefore.number, 103);
  const one = createRpc(['http://a/', 'http://down/'], { agreement: 2, fetch: async url => { if (url.includes('down')) throw new Error('offline'); return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: blocks(110) })); } });
  await assert.rejects(createChain({ deployBlock: 100 }, one).cutoffHeaders(), code('rpc_unavailable'));
});

test('Finality and canonical hashes come from one quorum: disjoint, conflicting or off-chain finality is rejected', async () => {
  const ts = n => CUTOFF + (n - 104) * 12;
  const h = (branch, n) => '0x' + branch.repeat(60) + n.toString(16).padStart(4, '0');
  const block = (branch, n) => ({ number: '0x' + n.toString(16), timestamp: '0x' + ts(n).toString(16), hash: h(branch, n), parentHash: h(branch, n - 1) });
  // spec: host -> { fin: [branch, height], numbered: branch | null (fails every numbered read) }
  const run = spec => {
    const trace = [];
    const fetch = async (url, init) => {
      const host = new URL(url).hostname.toUpperCase(), { params } = JSON.parse(init.body), p = spec[host];
      trace.push([host, params[0]]);
      if (params[0] === 'finalized') return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: block(...p.fin) }));
      const n = Number(params[0]);
      if (!p.numbered || n > p.head) return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, error: { code: -32000, message: 'unavailable' } }));
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: block(p.numbered, n) }));
    };
    const urls = Object.keys(spec).map(k => `http://${k}/`);
    return { trace, chain: createChain({ deployBlock: 100, contract: '0x' + '11'.repeat(20) }, createRpc(urls, { agreement: 2, fetch })) };
  };
  // The reviewer's case: A/B finalize branch a at 105 but answer nothing by number; C/D finalize only 102 on branch b.
  const disjoint = { A: { fin: ['a', 105], numbered: null }, B: { fin: ['a', 105], numbered: null },
    C: { fin: ['b', 102], numbered: 'b', head: 110 }, D: { fin: ['b', 102], numbered: 'b', head: 110 } };
  const r1 = run(disjoint);
  await assert.rejects(r1.chain.cutoffHeaders(), e => ['rpc_unavailable', 'rpc_disagreement'].includes(e.code));
  assert.ok(!r1.trace.some(([host, t]) => ['C', 'D'].includes(host) && t !== 'finalized' && Number(t) > 102), 'C/D are never asked for blocks they have not finalized');
  // The same with C/D on branch a: they still cannot vouch for 103-105 since they have not finalized them.
  const r2 = run({ ...disjoint, C: { fin: ['a', 102], numbered: 'a', head: 110 }, D: { fin: ['a', 102], numbered: 'a', head: 110 } });
  await assert.rejects(r2.chain.cutoffHeaders(), code('rpc_unavailable'));
  // Two providers finalized the same height with different hashes.
  const r3 = run({ A: { fin: ['a', 105], numbered: 'a', head: 110 }, B: { fin: ['a', 105], numbered: 'a', head: 110 }, C: { fin: ['b', 105], numbered: 'b', head: 110 } });
  await assert.rejects(r3.chain.cutoffHeaders(), code('rpc_disagreement'));
  // A lagging provider finalized a block that is not on the quorum's chain.
  const r4 = run({ A: { fin: ['a', 106], numbered: 'a', head: 110 }, B: { fin: ['a', 105], numbered: 'a', head: 110 }, C: { fin: ['b', 101], numbered: 'b', head: 110 } });
  await assert.rejects(r4.chain.cutoffHeaders(), code('rpc_disagreement'));
  // A finalizing provider contradicts its own finalized block when asked by number.
  const r5 = run({ A: { fin: ['a', 106], numbered: 'b', head: 110 }, B: { fin: ['a', 105], numbered: 'a', head: 110 } });
  await assert.rejects(r5.chain.cutoffHeaders(), code('rpc_disagreement'));
  // Healthy four-provider quorum: the cutoff pair comes from providers that finalized it, and lagging finality is consistent.
  const ok = run({ A: { fin: ['a', 107], numbered: 'a', head: 110 }, B: { fin: ['a', 105], numbered: 'a', head: 110 },
    C: { fin: ['a', 102], numbered: 'a', head: 110 }, D: { fin: ['a', 101], numbered: 'a', head: 110 } });
  const got = await ok.chain.cutoffHeaders();
  assert.equal(got.finalized.number, 105); assert.equal(got.finalized.hash, h('a', 105));
  assert.equal(got.lastBefore.number, 103); assert.equal(got.firstAtOrAfter.number, 104); assert.equal(got.firstAtOrAfter.hash, h('a', 104));
  assert.ok(!ok.trace.some(([host, t]) => ['C', 'D'].includes(host) && t !== 'finalized' && Number(t) > { C: 102, D: 101 }[host]), 'only the finality quorum is asked for the cutoff blocks');
  // assertCanonical re-derives finality: the pair is re-read from the new quorum and a changed hash is a reorg.
  await ok.chain.assertCanonical({ evidence: got });
  await assert.rejects(ok.chain.assertCanonical({ evidence: { ...got, lastBefore: { ...got.lastBefore, hash: h('b', 103) } } }), code('reorg'));
  // If finality falls back below the cutoff block, the pair is no longer finalized: also a stop.
  const back = run({ A: { fin: ['a', 103], numbered: 'a', head: 110 }, B: { fin: ['a', 103], numbered: 'a', head: 110 } });
  await assert.rejects(back.chain.assertCanonical({ evidence: got }), code('reorg'));
});

test('Without acceptance-time judge identity the ranking stays pending and no verdict fee is quoted', async () => {
  const w = world(); w.provenance = NO_PROVENANCE_SOURCE; w.boot();
  const done = await admitted(w); w.bind(done.jobId);
  w.fake.judge(done.jobId, (await w.chain.snapshot()).fields);
  const found = await w.judging.results();
  assert.equal(found.status, 'pending'); assert.equal(found.provenance.status, 'pending'); assert.equal(found.result, undefined);
  const next = await w.judging.request();
  assert.equal(next.status, 'judging'); assert.equal(next.provenance.status, 'pending'); assert.equal(w.fake.orders.size, 1, 'no oracle quote');
  await assert.rejects(w.judging.settlement(), code('no_oracle_request'));
  // a record bound to another artifact, or two reports from one agent, is refused the same way
  const bent = (change) => { w.provenance = async a => { const p = await w.fake.provenance(a); change(p.records); return p; }; w.boot(); };
  bent(r => { r[3].artifactSha256 = r[4].artifactSha256; });
  assert.equal((await w.judging.results()).provenance.code, 'provenance_mismatch');
  bent(r => { r.pop(); });
  assert.equal((await w.judging.results()).provenance.code, 'provenance_incomplete');
  bent(r => { r[1].seat = { ...r[0].seat }; });
  assert.equal((await w.judging.results()).provenance.code, 'provenance_mismatch');
  bent(() => {});
  assert.equal((await w.judging.results()).status, 'complete');
});

test('A mismatch while the Goal is executing stays pending; a failed Goal is never put to a paid panel without a terminal record', async () => {
  const w = world(), done = await admitted(w); w.bind(done.jobId);
  const job = w.fake.judge(done.jobId, (await w.chain.snapshot()).fields);
  job.state = 'executing';
  job.items[1].attempt = 2; // the item moved to attempt 2; its accepted submission still says attempt 1
  const found = await w.judging.results();
  assert.equal(found.status, 'pending'); assert.equal(found.evidence, 'inconsistent');
  assert.equal((await w.judging.request()).status, 'judging'); assert.equal(w.fake.orders.size, 1, 'no oracle quote');
  job.state = 'completed';
  assert.equal((await w.judging.results()).status, 'unusable');
  const failed = await w.judging.request();
  assert.equal(failed.status, 'failure_unverified'); assert.equal(w.fake.orders.size, 1, 'still no oracle quote'); assert.equal(w.fake.charges, 1);
});

test('Readiness emits exactly the gate IDs the site requires', () => {
  const required = JSON.parse(readFileSync(new URL('../../web/src/required-gates.json', import.meta.url), 'utf8'));
  assert.deepEqual(['contract', 'goal-body', ...FIXED_GATES.map(g => g.id), 'onchain-terms'], required);
});
