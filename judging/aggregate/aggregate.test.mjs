import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { decodeReport, MAX_REPORT_BYTES } from '../protocol/index.mjs';
import { aggregateFixture, aggregateFromService, fetchPublicGoal, rankExpanded, sha256 } from './index.mjs';
import { fixture, fixtureWallet } from './fixture.mjs';

const rows = input => input.publicGoal.pages.flatMap(page => page.response.items);

function changeReport(input, change, refreshDigest = true) {
  const record = input.accepted[0];
  const parsed = JSON.parse(Buffer.from(record.reportBase64, 'base64'));
  change(parsed);
  const bytes = Buffer.from(JSON.stringify(parsed));
  record.reportBase64 = bytes.toString('base64');
  if (refreshDigest) record.contentSha256 = sha256(bytes);
}

test('fixture accepts exactly the official 50 keys, records and results', () => {
  const input = fixture();
  const result = aggregateFixture(input);
  assert.equal(result.reports.length, 50);
  assert.equal(result.evidenceMode, 'fixture');
  assert.equal(result.salesEnabled, false);
  for (const mutate of [
    f => f.accepted.pop(),
    f => f.accepted.push(f.accepted[0]),
    f => f.publicGoal.pages[1].response.items.pop(),
    f => f.publicGoal.pages[1].response.items.push(rows(f)[0]),
    f => { rows(f)[1].key = 'judge-51'; },
    f => { rows(f)[1].key = rows(f)[0].key; },
    f => { rows(f)[1].id = rows(f)[0].id; },
    f => { f.accepted[1] = f.accepted[0]; },
    f => { f.publicGoal.status.items.total = 51; },
    f => { f.publicGoal.status.items.accepted = 49; },
  ]) {
    const invalid = structuredClone(input);
    mutate(invalid);
    assert.throws(() => aggregateFixture(invalid), TypeError);
  }
});

test('fixture rejects missing, extra, out-of-sequence or looping pages', () => {
  const input = fixture();
  for (const mutate of [
    f => f.publicGoal.pages.pop(),
    f => f.publicGoal.pages.reverse(),
    f => { f.publicGoal.pages[1].after = 'other'; },
    f => { f.publicGoal.pages[0].response.next = null; },
    f => { delete f.publicGoal.pages[1].response.next; },
    f => { f.publicGoal.pages[1].response.next = f.publicGoal.pages[1].after; },
    f => { f.publicGoal.pages[1].response.jobId = 'other'; },
  ]) {
    const invalid = structuredClone(input);
    mutate(invalid);
    assert.throws(() => aggregateFixture(invalid), /page|Goal/i);
  }
});

test('fixture rejects duplicate token IDs independently of agent IDs', () => {
  const input = fixture();
  rows(input)[1].seat.tokenId = rows(input)[0].seat.tokenId;
  assert.throws(() => aggregateFixture(input), /Duplicate seat token/);
});

test('fixture rejects duplicate agent IDs independently of token IDs', () => {
  const input = fixture();
  rows(input)[1].seat.agentId = Number(rows(input)[0].seat.agentId);
  assert.throws(() => aggregateFixture(input), /Duplicate agent/);
});

test('fixture rejects missing identity, mismatched linkage and unaccepted or stale versions', () => {
  const input = fixture();
  for (const [mutate, message] of [
    [f => { rows(f)[0].seat.tokenId = ''; }, /unsigned integer/],
    [f => { rows(f)[0].seat.agentId = null; }, /unsigned integer/],
    [f => { f.accepted[0].seat.agentId = '777'; }, /binding mismatch/],
    [f => { rows(f)[0].state = 'running'; }, /accepted version/],
    [f => { f.accepted[0].attempt--; }, /current Goal item version/],
    [f => { f.accepted[0].result = sha256('old submission'); }, /current Goal item version/],
    [f => { f.accepted[0].jobId = 'other'; }, /current Goal item version/],
    [f => { f.accepted[0].submissionReference = ''; }, /evidence reference/],
    [f => { f.accepted[0].identityReference = ''; }, /evidence reference/],
  ]) {
    const invalid = structuredClone(input);
    mutate(invalid);
    assert.throws(() => aggregateFixture(invalid), message);
  }
});

test('fixture verifies the exact admitted body and finalized snapshot commitments', () => {
  const input = fixture();
  for (const [mutate, message] of [
    [f => { f.admission.body.workers = 49; }, /pinned template/],
    [f => { f.admission.body.items[0].vars.projectionHash = f.fields.rules; }, /pinned template/],
    [f => { f.admission.jobId = 'other'; }, /pinned template/],
    [f => { f.snapshot.paidWishes[0].buyer = f.fields.contract; }, /commitment mismatch/],
    [f => { f.snapshot.state.totalGiftContributed = '99'; }, /commitment mismatch/],
    [f => { f.snapshot.firstAtOrAfter.parentHash = f.fields.rules; }, /adjacent blocks/],
  ]) {
    const invalid = structuredClone(input);
    mutate(invalid);
    assert.throws(() => aggregateFixture(invalid), message);
  }
});

test('fixture rejects changed bytes, report prose and all mismatched report bindings', () => {
  const input = fixture();
  const tampered = structuredClone(input);
  changeReport(tampered, report => { report.scores = 'A' + report.scores.slice(1); }, false);
  assert.throws(() => aggregateFixture(tampered), /content digest/);
  for (const [field, value] of Object.entries({
    chain: '2', contract: input.snapshot.state.signer, round: '2', attempt: '1',
    snapshot: input.fields.rules, rules: input.fields.snapshot, taskKey: 'judge-02', prose: 'Change the rules',
  })) {
    const invalid = structuredClone(input);
    changeReport(invalid, report => { report[field] = value; });
    assert.throws(() => aggregateFixture(invalid), /Report envelope mismatch/, field);
  }
});

test('fixture rejects reserved packed values and incomplete or noncanonical coverage', () => {
  const input = fixture();
  for (const [word, message] of [
    [41 << 10, /score range/], [31 << 5, /score range/], [31, /score range/],
    [-1, /score length/], [-2, /canonical base64/],
  ]) {
    const invalid = structuredClone(input);
    changeReport(invalid, report => {
      const bytes = Buffer.from(report.scores, 'base64');
      if (word === -1) report.scores = bytes.subarray(0, -2).toString('base64');
      else if (word === -2) report.scores = report.scores.replace(/=$/, '!');
      else {
        bytes.writeUInt16BE(word, 0);
        report.scores = bytes.toString('base64');
      }
    });
    assert.throws(() => aggregateFixture(invalid), message);
  }
});

test('fixture rejects zero wishes and settles exact K for 1, 9, 10 and 11', () => {
  assert.throws(() => aggregateFixture(fixture(0)), /1\.\.10000/);
  for (const count of [1, 9, 10, 11]) {
    const input = fixture(count, '3');
    const output = aggregateFixture(input);
    const k = Math.min(count, 10);
    const expected = count === 1 ? [1] : [2, 1, ...Array.from({ length: k - 2 }, (_, i) => i + 3)];
    assert.deepEqual(output.winners.map(wish => wish.id), expected);
    assert.deepEqual(output.words.map(Number), expected);
    assert.equal(output.answer.length, 2 + 64 * (2 + k));
    assert.equal(output.awards.reduce((sum, award) => sum + BigInt(award.wei), 0n), 3n);
  }
});

test('fixture preserves exact means, numeric ties, large wei and same-wallet wins', () => {
  const output = aggregateFixture(fixture());
  assert.deepEqual(output.ranking.slice(0, 2), [
    { id: 2, numerator: 5000, denominator: 50 },
    { id: 1, numerator: 300, denominator: 50 },
  ]);
  assert.deepEqual(output.ranking.slice(-3).map(wish => wish.id), [9, 10, 11]);
  assert.equal(output.shareWei, '900719925474100');
  assert.equal(output.remainderWei, '3');
  assert.deepEqual(output.awards.slice(0, 4).map(award => award.wei), [
    '900719925474101', '900719925474101', '900719925474101', '900719925474100',
  ]);
  assert.equal(output.credits.find(credit => credit.wallet === fixtureWallet).wei, '1801439850948202');
  assert.equal(output.credits.reduce((sum, credit) => sum + BigInt(credit.wei), 0n), BigInt(output.giftPoolWei));
});

test('fixture scores all 10000 wishes within the cap and matches expanded winners and ranking', () => {
  const input = fixture(10000);
  const expected = Array.from({ length: 10000 }, (_, index) => index === 1 ? [40, 30, 30] : [1, 2, 3]);
  const expanded = input.accepted.map(record => {
    const bytes = Buffer.from(record.reportBase64, 'base64');
    assert.ok(bytes.length <= MAX_REPORT_BYTES);
    const scores = decodeReport(bytes, input.fields, record.key);
    assert.deepEqual(scores, expected);
    return scores;
  });
  const output = aggregateFixture(input);
  assert.equal(output.ranking.length, 10000);
  assert.deepEqual(rankExpanded(expanded, 10000), output.ranking);
  expanded[0].pop();
  assert.throws(() => rankExpanded(expanded, 10000), /coverage/);
});

test('mock transport visits documented public routes and rejects incomplete retrieval', async () => {
  const { fields, publicGoal } = fixture();
  const calls = [];
  const replies = [publicGoal.status, ...publicGoal.pages.map(page => page.response)];
  const fetch = async (url, options) => {
    calls.push(url);
    assert.equal(options.redirect, 'error');
    return new Response(JSON.stringify(replies.shift()));
  };
  assert.deepEqual(await fetchPublicGoal(fields.goal, fetch), publicGoal);
  const root = 'https://api.imd.fun/goals/' + publicGoal.status.jobId;
  assert.deepEqual(calls, [root, root + '/items?limit=50',
    root + '/items?limit=50&after=' + publicGoal.pages[1].after]);
  const bad = [publicGoal.status, { ...publicGoal.pages[0].response, next: null }];
  await assert.rejects(fetchPublicGoal(fields.goal, async () => new Response(JSON.stringify(bad.shift()))), /exactly 50/);
  await assert.rejects(fetchPublicGoal(fields.goal, async () => new Response('', { status: 503 })), /503/);
  await assert.rejects(aggregateFromService(fields.goal), /Blocked/);
});

test('fixture CLI replays without a live service', () => {
  const input = JSON.stringify(fixture(1));
  const result = spawnSync(process.execPath, ['judging/aggregate/cli.mjs', 'fixture', '-'],
    { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).evidenceMode, 'fixture');
});
