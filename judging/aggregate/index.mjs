import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import {
  answerWords, binding, buildGoal, decodeReport, encodeAnswer, goalHexToUuid, MAX_REPORT_BYTES,
  projectionDocument, projectionHash, TASK_KEYS, TEMPLATE_HASH, verifySnapshot, winnerCount,
} from '../protocol/index.mjs';
import { hex, uint } from '../protocol/ethereum.mjs';
import { fetchPublicGoal, reconcilePages, requireEvidence } from './evidence.mjs';

export { fetchPublicGoal } from './evidence.mjs';
export const VERSION = 'imd-tree-aggregate-v1';
const PANEL_SIZE = TASK_KEYS.length;
const SOURCE_PATHS = [
  'judging/aggregate/index.mjs', 'judging/aggregate/evidence.mjs', 'judging/aggregate/cli.mjs',
  'judging/protocol/index.mjs', 'judging/protocol/terms.mjs', 'judging/protocol/ethereum.mjs',
];

export function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function digest(value) {
  requireEvidence(typeof value === 'string' && value.length === 64 && !/[^0-9a-f]/.test(value), 'Expected lowercase SHA-256 hex');
  return value;
}

function reference(value) {
  requireEvidence(typeof value === 'string' && value.trim().length > 0, 'Missing evidence reference');
  return value;
}

function reportBytes(base64) {
  requireEvidence(typeof base64 === 'string' && base64.length <= 4 * Math.ceil(MAX_REPORT_BYTES / 3),
    'Missing report bytes or report cap exceeded');
  const bytes = Buffer.from(base64, 'base64');
  requireEvidence(bytes.toString('base64') === base64 && bytes.length <= MAX_REPORT_BYTES,
    'Noncanonical report bytes or report cap exceeded');
  return bytes;
}

function rank(totals) {
  return Array.from(totals, (numerator, index) => ({ id: index + 1, numerator, denominator: PANEL_SIZE }))
    .sort((a, b) => b.numerator - a.numerator || a.id - b.id);
}

// Expanded triples are an audit representation with implicit contiguous IDs.
// Official accepted payloads always use the protocol's packed format.
export function rankExpanded(reports, wishes) {
  winnerCount(wishes);
  requireEvidence(Array.isArray(reports) && reports.length === PANEL_SIZE, 'Expected exactly 50 expanded reports');
  const totals = new Uint16Array(Number(wishes));
  for (const scores of reports) {
    requireEvidence(Array.isArray(scores) && scores.length === totals.length, 'Incomplete expanded coverage');
    for (const [index, triple] of scores.entries()) {
      requireEvidence(Array.isArray(triple) && triple.length === 3, 'Expected expanded score triple');
      const [s, o, i] = triple;
      requireEvidence(Number.isInteger(s) && s >= 0 && s <= 40 &&
        Number.isInteger(o) && o >= 0 && o <= 30 && Number.isInteger(i) && i >= 0 && i <= 30,
      'Invalid expanded score range');
      totals[index] += s + o + i;
    }
  }
  return rank(totals);
}

function allocate(winners, snapshot) {
  const pool = uint(snapshot.state.totalGiftContributed);
  const count = BigInt(winners.length);
  const share = pool / count;
  const remainder = pool % count;
  const credits = new Map();
  const awards = winners.map(({ id }) => id).sort((a, b) => a - b).map((id, index) => {
    const wallet = hex(snapshot.paidWishes[id - 1].buyer, 20);
    const wei = share + (BigInt(index) < remainder ? 1n : 0n);
    credits.set(wallet, (credits.get(wallet) ?? 0n) + wei);
    return { id, wallet, wei: wei.toString() };
  });
  return {
    giftPoolWei: pool.toString(),
    shareWei: share.toString(),
    remainderWei: remainder.toString(),
    awards,
    credits: [...credits.keys()].sort().map(wallet => ({ wallet, wei: credits.get(wallet).toString() })),
  };
}

function aggregate({ fields, snapshot, chainReference, publicGoal, admission, accepted }, evidenceMode) {
  const k = winnerCount(fields.wishes);
  const attemptBinding = binding(fields);
  const goal = goalHexToUuid(fields.goal);
  const projection = verifySnapshot(fields, {
    ...snapshot,
    paidWishes: snapshot.paidWishes.map(({ wishBytesHex, ...wish }) => {
      requireEvidence(typeof wishBytesHex === 'string' && wishBytesHex.length >= 2 &&
        wishBytesHex.length <= 560 && wishBytesHex.length % 2 === 0 && !/[^0-9a-f]/.test(wishBytesHex),
        'Expected canonical raw wish bytes hex');
      return { ...wish, wishBytes: Buffer.from(wishBytesHex, 'hex') };
    }),
  });
  const projectionDigest = projectionHash(projection);
  const expected = buildGoal(admission?.projectionUrl, projectionDigest);
  requireEvidence(admission.jobId === goal && isDeepStrictEqual(admission.body, expected) &&
    publicGoal.status?.objective === expected.objective, 'Wrong admitted Goal or pinned template');
  reference(admission.reference);
  reference(chainReference);

  const rows = reconcilePages(publicGoal, goal);
  requireEvidence(Array.isArray(accepted) && accepted.length === PANEL_SIZE, 'Expected exactly 50 authenticated results');
  const records = new Map(accepted.map(record => [record.key, record]));
  const tasks = new Set();
  const items = new Set();
  const tokens = new Set();
  const agents = new Set();
  const totals = new Uint16Array(Number(fields.wishes));
  const reports = rows.map(row => {
    requireEvidence(TASK_KEYS.includes(row?.key) && !tasks.has(row.key), 'Unexpected or duplicate judge task');
    tasks.add(row.key);
    requireEvidence(typeof row.id === 'string' && row.id.trim().length > 0 && !items.has(row.id),
      'Missing or duplicate Goal item ID');
    items.add(row.id);
    requireEvidence(row.state === 'accepted' && uint(row.attempt) > 0n, 'Item does not have an accepted version');
    const result = digest(row.result);
    const tokenId = uint(row.seat?.tokenId).toString();
    const agentId = uint(row.seat?.agentId).toString();
    requireEvidence(!tokens.has(tokenId), 'Duplicate seat token identity');
    requireEvidence(!agents.has(agentId), 'Duplicate agent identity');
    tokens.add(tokenId);
    agents.add(agentId);

    const record = records.get(row.key);
    requireEvidence(record?.jobId === goal && record.itemId === row.id &&
      uint(record.attempt) === uint(row.attempt) && record.result === result,
    'Accepted submission does not match the current Goal item version');
    requireEvidence(uint(record.seat?.tokenId).toString() === tokenId &&
      uint(record.seat?.agentId).toString() === agentId, 'Authenticated seat binding mismatch');
    const bytes = reportBytes(record.reportBase64);
    const contentSha256 = digest(record.contentSha256);
    requireEvidence(sha256(bytes) === contentSha256, 'Report content digest mismatch');
    decodeReport(bytes, fields, row.key).forEach(([s, o, i], index) => { totals[index] += s + o + i; });
    return {
      key: row.key, itemId: row.id, attempt: uint(row.attempt).toString(), result,
      seat: { tokenId, agentId }, contentSha256, reportBase64: record.reportBase64,
      submissionReference: reference(record.submissionReference),
      identityReference: reference(record.identityReference),
    };
  }).sort((a, b) => a.key < b.key ? -1 : 1);

  const ranking = rank(totals);
  const winners = ranking.slice(0, k);
  const words = answerWords(winners.map(({ id }) => id), fields.wishes);
  return {
    version: VERSION,
    sourceSha256: Object.fromEntries(SOURCE_PATHS.map(path =>
      [path, sha256(readFileSync(new URL(`../../${path}`, import.meta.url)))])),
    evidenceMode,
    salesEnabled: false,
    goal, attemptBinding, templateHash: TEMPLATE_HASH, projectionHash: projectionDigest,
    projectionDocument: projectionDocument(projection),
    fields, chainReference, snapshot, admission, publicGoal, reports, ranking, winners,
    ...allocate(winners, snapshot),
    words, answer: encodeAnswer(words, fields.wishes),
  };
}

export function aggregateFixture(input) {
  return aggregate(input, 'fixture');
}

// authenticate is trusted, deployment-owned code. Its implementation must
// establish public provenance and active finalized chain state. A request body
// or the public Goal JSON cannot implement that trust boundary.
export async function aggregateFromService(goal, authenticate, fetchPublic = globalThis.fetch) {
  requireEvidence(typeof authenticate === 'function',
    'Blocked: no authenticated public IMD provenance and finalized chain adapter configured');
  const publicGoal = await fetchPublicGoal(goal, fetchPublic);
  // Preserve the exact fetched view even if the adapter changes its copy.
  const verified = await authenticate(goal, structuredClone(publicGoal));
  requireEvidence(verified && goalHexToUuid(verified.fields?.goal) === goalHexToUuid(goal),
    'Authenticated chain state does not bind the requested Goal');
  return aggregate({ ...verified, publicGoal }, 'service-adapter');
}
