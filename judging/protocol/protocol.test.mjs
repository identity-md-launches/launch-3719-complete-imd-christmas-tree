import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import * as p from './index.mjs';
import { hashWords, word } from './ethereum.mjs';

const vector = JSON.parse(readFileSync(new URL('./vectors.json', import.meta.url), 'utf8'));
const { fields, window } = vector;
const uuid = '12345678-9abc-4def-8123-456789abcdef';
const blockHash = '0x' + '66'.repeat(32);
const nextHash = '0x' + '77'.repeat(32);
const projectionUrl = 'https://example.test/paid-wishes.json';

function snapshotEvidence() {
  return {
    lastBefore: { number: 99, timestamp: p.CUTOFF - 1, hash: blockHash, parentHash: nextHash },
    firstAtOrAfter: { number: 100, timestamp: p.CUTOFF, hash: nextHash, parentHash: blockHash },
    paidWishes: vector.paidWishes.map(({ text, ...wish }) => ({ ...wish, wishBytes: Buffer.from(text) })),
    state: {
      wishCount: 2, wishesHash: vector.wishesHash, snapshotHash: fields.snapshot,
      rulesHash: fields.rules, signer: vector.signer, totalGiftContributed: vector.totalGiftContributed,
    },
  };
}

function fixture() {
  const projection = p.verifySnapshot(fields, snapshotEvidence());
  const admission = { jobId: uuid, projectionUrl, body: p.buildGoal(projectionUrl, p.projectionHash(projection)) };
  const items = p.TASK_KEYS.map((key, index) => ({
    jobId: uuid, key, state: 'accepted', seat: { tokenId: String(index + 1), agentId: String(100 + index) },
    report: p.encodeReport(fields, key, vector.scores),
  }));
  return { projection, admission, items };
}

test('Ethereum Keccak and predecessor Solidity question vectors', () => {
  assert.equal(p.keccak256(''), '0xc5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470');
  assert.equal(p.keccak256('abc'), '0x4e03657aea45a94fc7d47ba826c8d667c0d1e6e33a64a036ec44f58fa12d6c45');
  const predecessor = {
    ...fields, contract: '0x5615deb798bb3e4dfa0139dfa1b3d433cc23b72f', wishes: 1,
    bind: fields.start, goal: '0x00000000000000000000000000000001',
    snapshot: '0xd0a8b01a6f625faa3b3c0ad78a9008be033c2e0629ee85a2e57335802cc8ef90',
    rules: '0x36053b84f2481524853d62677676feaff3672e549b5587ae0e27d2a4d530be35',
  };
  assert.equal(p.questionHash(predecessor, { fromBlock: 90, toBlock: 99 }, 'Return winning wish IDs.',
    [{ key: 'rules', value: 'Score sincerity 40 originality 30 positive impact 30.' }]),
  '0x2d767944401ede269cf1418e3a7d3187cd59408ec78346f247aec47af19e60ea');
});

test('Frozen question and rules ABI match Cast vectors', () => {
  assert.equal(p.frozenRulesHash(vector.signer), fields.rules);
  assert.equal(p.questionDocument(fields, window), vector.document);
  assert.equal(p.questionHash(fields, window), vector.questionHash);
  assert.equal(p.PANEL_TERMS.panel, 50);
  assert.equal(p.PRODUCTION_SIGNER, null);
  assert.throws(() => p.frozenTerms(p.PRODUCTION_SIGNER));
});

test('Question respects limits including largest binding and separates API-only fields', () => {
  const max256 = (1n << 256n) - 1n;
  const max64 = (1n << 64n) - 1n;
  const max = { ...fields, chain: max256, attempt: max256, start: max64, bind: max64, wishes: 10000 };
  const binding = p.binding(max);
  assert.equal(binding.length, 491);
  assert.ok(binding.length <= 512);
  assert.deepEqual(binding.split(';').map(part => part.split('=')[0]),
    ['contract','chain','round','attempt','start','bind','goal','snapshot','rules','wishes','k']);
  assert.ok(p.questionDocument(max, { fromBlock: max64, toBlock: max64 }).includes(`"chainId":${max256}`));
  assert.ok(p.QUESTION.length <= 2000);
  assert.ok(p.DEFINITIONS.every(({ key, value }) => key.length <= 64 && value.length <= 512));
  const request = p.oracleRequest(fields, window);
  assert.equal(request.head, 2);
  assert.deepEqual(request.consumer, { chainId: 1, verifyingContract: fields.contract });
  assert.throws(() => p.questionDocument(fields, { fromBlock: 100, toBlock: 99 }));
  assert.throws(() => p.questionDocument(fields, window, '"'));
  assert.throws(() => p.questionDocument(fields, window, p.QUESTION, [...p.DEFINITIONS].reverse()));
  assert.throws(() => p.questionDocument({ ...fields, wishes: 0 }, window));
  assert.throws(() => p.oracleRequest(max, window), /safe JSON integers/);
});

test('Oracle request asks for a panel larger than its quorum and only for results the contract accepts', () => {
  const request = p.oracleRequest(fields, window);
  assert.deepEqual([request.panelSize, request.quorum], [p.ORACLE_PANEL.panelSize, p.ORACLE_PANEL.quorum]);
  // One silent or differing seat must not leave a bound attempt without a verdict or a signed failure.
  assert.ok(request.panelSize > request.quorum);
  // Whatever the service signs at this quorum meets the frozen minimums and is a majority of the panel.
  assert.ok(request.panelSize >= p.PANEL_TERMS.panel && request.panelSize <= p.MAX_PANEL_SIZE);
  assert.ok(request.quorum >= p.PANEL_TERMS.quorum && request.quorum >= p.PANEL_TERMS.agreed);
  assert.ok(request.quorum * 2 > request.panelSize);
  for (const [panelSize, quorum] of [[50, 50], [99, 50], [100, 51], [100, 100]]) {
    const custom = p.oracleRequest(fields, window, { panelSize, quorum });
    assert.deepEqual([custom.panelSize, custom.quorum], [panelSize, quorum]);
    assert.equal(JSON.stringify({ ...custom, panelSize: request.panelSize, quorum: request.quorum }),
      JSON.stringify(request));
  }
  for (const [panelSize, quorum] of [[100, 50], [49, 49], [60, 49], [101, 60], [60, 61], [75.5, 50], ['75', 50]]) {
    assert.throws(() => p.oracleRequest(fields, window, { panelSize, quorum }), /frozen minimums/);
  }
  // The panel fields are the request's alone: the hashed document does not carry them.
  assert.ok(!p.questionDocument(fields, window).includes('panelSize'));
});

test('Question refuses an address or 32-byte hex value the oracle intake would lowercase', () => {
  const mixedAddress = '0x5598AA9146215BC13EB26F2C692AD1461FD32982';
  const mixedWord = '0x91A3E491C9DC4A399BBC418154F1BDEEA77713BD81914D8BFEE20E14CBB39944';
  const entry = value => [{ key: 'signer', value }];
  for (const value of [mixedAddress, mixedWord, '0x' + '0'.repeat(39) + 'A']) {
    assert.throws(() => p.questionDocument(fields, window, 'q', entry(value)), /must be lowercase/);
    assert.throws(() => p.questionDocument(fields, window, value, []), /must be lowercase/);
  }
  for (const value of [mixedAddress.toLowerCase(), mixedWord.toLowerCase(), `Signer ${mixedAddress}.`,
    mixedAddress + 'A', mixedAddress.slice(0, -1), mixedAddress.replace('0x', '0X'), mixedAddress.slice(0, -1) + 'G']) {
    assert.ok(p.questionDocument(fields, window, 'q', entry(value)).includes(`"signer":"${value}"`));
  }
  assert.ok([p.QUESTION, ...p.DEFINITIONS.flatMap(({ key, value }) => [key, value])]
    .every(text => !/^0x[0-9a-fA-F]+$/.test(text)));
});

test('Goal UUID conversion is raw byte order, including uppercase and leading zeroes', () => {
  assert.equal(p.goalHexToUuid(fields.goal.toUpperCase().replace('0X', '0x')), uuid);
  assert.equal(p.goalUuidToHex(uuid.toUpperCase()), fields.goal);
  assert.equal(p.goalHexToUuid('0x00000000000000000000000000000001'), '00000000-0000-0000-0000-000000000001');
  for (const bad of [uuid, '0x123', '0x' + '00'.repeat(16), '0x' + 'aa'.repeat(32)]) {
    assert.throws(() => p.goalHexToUuid(bad));
  }
  for (const bad of [fields.goal, uuid + ' ', '00000000-0000-0000-0000-000000000000', uuid.replaceAll('-', '')]) {
    assert.throws(() => p.goalUuidToHex(bad));
  }
});

test('Verified snapshot projects ID and text only, and rejects changed cutoff or commitments', () => {
  const projection = p.verifySnapshot(fields, snapshotEvidence());
  assert.deepEqual(projection.wishes, [{ id: 1, text: 'Plant a tree.' }, { id: 2, text: 'Help my neighbor.' }]);
  assert.deepEqual(Object.keys(projection), ['schema','chain','contract','round','attempt','snapshot','rules','wishes']);
  for (const tamper of [
    e => { e.firstAtOrAfter.number++; },
    e => { e.firstAtOrAfter.timestamp--; },
    e => { e.firstAtOrAfter.parentHash = nextHash; },
    e => { e.paidWishes.reverse(); },
    e => { e.paidWishes[1].slot = 0; },
    e => { e.paidWishes[1].wishBytes = Buffer.from('Altered wish.'); },
    e => { e.state.totalGiftContributed = '1'; },
    e => { e.state.signer = fields.contract; },
  ]) {
    const evidence = snapshotEvidence();
    tamper(evidence);
    assert.throws(() => p.verifySnapshot(fields, evidence));
  }
  assert.throws(() => p.projectionHash({ ...projection }));
});

test('Static template commitment precedes rules and substitution and generates exactly 50 tasks', () => {
  const { admission, projection } = fixture();
  const body = admission.body;
  assert.equal(p.keccak256(JSON.stringify(p.TASK_TEMPLATE)), p.TEMPLATE_HASH);
  assert.equal(p.TEMPLATE_HASH, '0xaaba7b721a63cbfff830f95db84eb7fd073e07ff9cc9c54dec22553540509d36');
  assert.ok(p.DEFINITIONS.find(d => d.key === 'template').value.includes(p.TEMPLATE_HASH));
  assert.ok(!JSON.stringify(p.TASK_TEMPLATE).includes(fields.rules));
  assert.equal(body.items.length, 50);
  assert.deepEqual(body.items.map(item => item.key), p.TASK_KEYS);
  for (const { key, vars } of body.items) {
    assert.deepEqual(vars, { task: key });
    assert.ok(Object.keys(vars).every(name => /^[a-z]+$/.test(name)), 'The live schema refuses uppercase var names');
    assert.ok(body.brief.replace(/{{(\w+)}}/g, (_, field) => vars[field]).length <= 3000);
  }
  assert.ok(body.brief.includes(projectionUrl) && body.brief.includes(p.projectionHash(projection)));
  assert.deepEqual(body.brief.match(/{{\w+}}/g), ['{{task}}']);
  assert.throws(() => p.buildGoal('https://example.test/{{field}}', fields.snapshot));
});

test('Packed report vector is big-endian and lossless', () => {
  assert.equal(p.encodeReport(fields, 'judge-01', vector.scores), vector.report);
  assert.equal(JSON.parse(vector.report).scores, 'o94EQw==');
  assert.equal(Buffer.from('o94EQw==', 'base64').toString('hex'), 'a3de0443');
  assert.deepEqual(p.decodeReport(Buffer.from(vector.report), fields, 'judge-01'), vector.scores);
});

test('Ten thousand wishes roundtrip in one report within 64000 bytes', () => {
  const full = { ...fields, wishes: 10000, chain: (1n << 256n) - 1n, attempt: (1n << 256n) - 1n };
  const scores = Array.from({ length: 10000 }, (_, i) => [i % 41, i % 31, (i + 1) % 31]);
  const report = p.encodeReport(full, 'judge-50', scores);
  assert.equal(JSON.parse(report).scores.length, 26668);
  assert.equal(Buffer.byteLength(report), 27137);
  assert.ok(Buffer.byteLength(report) <= p.MAX_REPORT_BYTES);
  assert.deepEqual(p.decodeReport(report, full, 'judge-50'), scores);
});

test('Reject out-of-range packed fields, incomplete reports and tampering', () => {
  for (const score of [[41,0,0],[0,31,0],[0,0,31],[-1,0,0],[0,1.1,0],[0,'1',0]]) {
    assert.throws(() => p.encodeScores([score]));
  }
  for (const packed of ['a400', '03e0', '001f', 'ffff']) {
    assert.throws(() => p.decodeScores(Buffer.from(packed, 'hex').toString('base64'), 1), /range/);
  }
  for (const invalid of ['o94EQw', 'o94EQx==', 'o94EQw=\n', 'a430', '']) {
    assert.throws(() => p.decodeScores(invalid, 2));
  }
  assert.throws(() => p.encodeReport(fields, 'judge-01', [[0,0,0]]));
  assert.throws(() => p.decodeReport(vector.report, fields, 'judge-02'));
  assert.throws(() => p.decodeReport(vector.report, { ...fields, attempt: 2 }, 'judge-01'));
  assert.throws(() => p.decodeReport(vector.report, { ...fields, snapshot: fields.rules }, 'judge-01'));
  assert.throws(() => p.decodeReport(vector.report, { ...fields, wishes: 3 }, 'judge-01'));
  assert.throws(() => p.decodeReport(vector.report.replace('"schema":', '"extra":1,"schema":'), fields, 'judge-01'));
});

test('Aggregate all 50 reports, break ties by ID, and keep both wins for one buyer', () => {
  const { projection, admission, items } = fixture();
  const result = p.evaluateGoal(fields, projection, { admission, items: items.toReversed() });
  assert.equal(result.status, 'complete');
  assert.deepEqual(result.winners, [{ id: 1, sum: 5000 }, { id: 2, sum: 300 }]);
  const tied = items.map(item => ({ ...item, report: p.encodeReport(fields, item.key, [[3,2,1],[1,2,3]]) }));
  assert.deepEqual(p.evaluateGoal(fields, projection, { admission, items: tied }).winners,
    [{ id: 1, sum: 300 }, { id: 2, sum: 300 }]);
  assert.equal(result.answer, '0x' + [32,2,1,2].map(n => n.toString(16).padStart(64, '0')).join(''));
});

test('Top ten selection excludes lower scores without coalescing wish IDs', () => {
  const count = 12;
  const evidence = snapshotEvidence();
  const buyer = vector.paidWishes[0].buyer;
  let previous = '00'.repeat(32);
  evidence.paidWishes = Array.from({ length: count }, (_, index) => {
    const id = index + 1;
    const wishBytes = Buffer.from(`Wish ${id}`);
    previous = hashWords([previous, word(id), word(BigInt(buyer)), word(index), p.keccak256(wishBytes).slice(2)]).slice(2);
    return { id, buyer, slot: index, wishBytes };
  });
  const snapshot = hashWords([word(1), word(BigInt(fields.contract)), word(1), word(count), previous,
    word(evidence.state.totalGiftContributed)]);
  Object.assign(evidence.state, { wishCount: count, wishesHash: '0x' + previous, snapshotHash: snapshot });
  const extended = { ...fields, snapshot, wishes: count };
  const projection = p.verifySnapshot(extended, evidence);
  const { admission, items } = fixture();
  admission.body = p.buildGoal(projectionUrl, p.projectionHash(projection));
  const scores = Array.from({ length: count }, (_, index) => [index, 0, 0]);
  const reports = items.map(item => ({ ...item, report: p.encodeReport(extended, item.key, scores) }));
  const outcome = p.evaluateGoal(extended, projection, { admission, items: reports });
  assert.deepEqual(outcome.winners.map(({ id }) => id), [12,11,10,9,8,7,6,5,4,3]);
  assert.equal(outcome.words.length, 10);
});

test('Reject duplicate tokens or agents, wrong Goal and noncanonical admitted tasks', () => {
  const { projection, admission, items } = fixture();
  for (const identity of ['tokenId', 'agentId']) {
    const changed = structuredClone(items);
    changed[1].seat[identity] = Number(changed[0].seat[identity]);
    assert.throws(() => p.evaluateGoal(fields, projection, { admission, items: changed }), /unique/);
  }
  assert.throws(() => p.evaluateGoal(fields, projection, { admission, items: [...items.slice(1), items[1]] }), /duplicate/);
  const tampered = structuredClone(admission);
  tampered.body.items[0].vars.taskKey = 'judge-02';
  assert.throws(() => p.evaluateGoal(fields, projection, { admission: tampered, items }), /template/);
  assert.throws(() => p.evaluateGoal({ ...fields, goal: fields.goal.slice(0, -1) + '0' }, projection, { admission, items }),
    /Goal/);
});

test('Pending is distinct from terminal failure and cannot suppress a completed verdict', () => {
  const { projection, admission, items } = fixture();
  assert.deepEqual(p.evaluateGoal(fields, projection, { admission, items: items.slice(1), elapsed: 999999999 }),
    { status: 'pending' });
  assert.deepEqual(p.evaluateGoal(fields, projection, { admission, items: [...items.slice(1), { ...items[0], state: 'failed' }] }),
    { status: 'pending' });
  assert.deepEqual(p.evaluateGoal(fields, projection, { admission, items: [...items.slice(1), { ...items[0], report: null }] }),
    { status: 'pending' });
  const terminalFailure = { jobId: uuid, reference: 'local verified-adapter fixture' };
  const failed = p.evaluateGoal(fields, projection, { admission, items: items.slice(1), terminalFailure });
  assert.equal(failed.status, 'failed');
  assert.deepEqual(failed.words, [p.FAILURE_WORD, p.FAILURE_WORD]);
  assert.equal(p.evaluateGoal(fields, projection, { admission, items, terminalFailure }).status, 'complete');
  const malformed = [...items.slice(1), { ...items[0], report: '{}' }];
  assert.throws(() => p.evaluateGoal(fields, projection, { admission, items: malformed }), /envelope/);
  assert.equal(p.evaluateGoal(fields, projection, { admission, items: malformed, terminalFailure }).status, 'failed');
  assert.throws(() => p.evaluateGoal(fields, projection, { admission, items: [], terminalFailure: { ...terminalFailure, jobId: '' } }));
  assert.throws(() => p.encodeAnswer([], 2));
  assert.throws(() => p.encodeAnswer([p.FAILURE_WORD, p.answerWords([1], 1)[0]], 2));
  assert.throws(() => p.answerWords([1, 1], 2));
  assert.equal(p.failureWords(10000).length, 10);
  assert.throws(() => p.failureWords(0));
});

test('Question accepts at most the 16 frozen definitions the contract accepts', () => {
  const entry = (i) => ({ key: `c${String(i).padStart(2, '0')}`, value: 'v' });
  const sixteen = Array.from({ length: 16 }, (_, i) => entry(i));
  assert.ok(p.questionDocument(fields, window, p.QUESTION, sixteen).includes('"c15":"v"'));
  assert.throws(() => p.questionDocument(fields, window, p.QUESTION, [...sixteen, entry(16)]),
    /Too many frozen definitions/);
  assert.ok(p.DEFINITIONS.length <= 16);
});
