import { isDeepStrictEqual } from 'node:util';
import { hashWords, hex, keccak256, requireThat, uint, word } from './ethereum.mjs';
import {
  answerWords, attemptContext, buildGoal, CUTOFF, encodeAnswer, failureWords, frozenRulesHash, goalHexToUuid,
  MAX_REPORT_BYTES, MAX_WISHES, PROJECTION_SCHEMA, REPORT_SCHEMA, TASK_KEYS, winnerCount,
} from './terms.mjs';

export * from './terms.mjs';
export { keccak256 } from './ethereum.mjs';

const utf8 = new TextDecoder('utf-8', { ignoreBOM: true });
const strictUtf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const verifiedProjections = new WeakSet();

function block(header) {
  return {
    number: uint(header.number, 64),
    timestamp: uint(header.timestamp, 64),
    hash: hex(header.hash, 32),
    parentHash: hex(header.parentHash, 32),
  };
}

// The caller supplies canonical finalized headers/state and paid-only records
// from an authenticated chain view. Header adjacency alone cannot prove finality.
export function verifySnapshot(fields, evidence) {
  const context = attemptContext(fields);
  const cutoffBlock = block(evidence.lastBefore);
  const successor = block(evidence.firstAtOrAfter);
  requireThat(cutoffBlock.timestamp < CUTOFF && successor.timestamp >= CUTOFF &&
    successor.number === cutoffBlock.number + 1n && successor.parentHash === cutoffBlock.hash,
  'Expected adjacent blocks straddling cutoff');

  const { paidWishes, state } = evidence;
  requireThat(Array.isArray(paidWishes) && BigInt(paidWishes.length) === uint(state.wishCount),
    'Paid wish count mismatch');
  winnerCount(paidWishes.length);
  requireThat(BigInt(paidWishes.length) === uint(fields.wishes), 'Attempt wish count mismatch');
  let rolling = '0x' + '00'.repeat(32);
  const slots = new Set();
  const wishes = Array.from(paidWishes, ({ id, buyer, slot, wishBytes }, index) => {
    requireThat(uint(id) === BigInt(index + 1), 'Expected contiguous wish IDs');
    const address = hex(buyer, 20);
    const slotNumber = uint(slot, 16);
    requireThat(BigInt(address) > 0n && slotNumber < MAX_WISHES && !slots.has(slotNumber), 'Invalid paid purchase');
    slots.add(slotNumber);
    requireThat(wishBytes instanceof Uint8Array && wishBytes.length >= 1 && wishBytes.length <= 280,
      'Expected 1..280 raw wish bytes');
    rolling = hashWords([
      rolling.slice(2), word(id), word(BigInt(address)), word(slotNumber), keccak256(wishBytes).slice(2),
    ]);
    return Object.freeze({ id: index + 1, text: utf8.decode(wishBytes) });
  });
  const snapshot = hashWords([
    word(context.chain), word(BigInt(context.contract)), word(context.round),
    word(wishes.length), rolling.slice(2), word(state.totalGiftContributed),
  ]);
  requireThat(hex(state.wishesHash, 32) === rolling && hex(state.snapshotHash, 32) === snapshot &&
    context.snapshot === snapshot && hex(state.rulesHash, 32) === context.rules &&
    frozenRulesHash(state.signer) === context.rules, 'Finalized snapshot commitment mismatch');

  const projection = Object.freeze({ schema: PROJECTION_SCHEMA, ...context, wishes: Object.freeze(wishes) });
  verifiedProjections.add(projection);
  return projection;
}

export function projectionDocument(projection) {
  requireThat(verifiedProjections.has(projection), 'Expected a projection derived by verifySnapshot');
  return JSON.stringify(projection);
}

export function projectionHash(projection) {
  return keccak256(projectionDocument(projection));
}

function component(value, max) {
  return Number.isInteger(value) && value >= 0 && value <= max;
}

export function encodeScores(scores) {
  requireThat(Array.isArray(scores), 'Expected an array of score triples');
  winnerCount(scores.length);
  const buffer = Buffer.alloc(scores.length * 2);
  for (let index = 0; index < scores.length; index++) {
    const score = scores[index];
    requireThat(Array.isArray(score) && score.length === 3, 'Expected one score triple per wish');
    const [s, o, i] = score;
    requireThat(component(s, 40) && component(o, 30) && component(i, 30), 'Invalid score range');
    buffer.writeUInt16BE((s << 10) | (o << 5) | i, index * 2);
  }
  return buffer.toString('base64');
}

export function decodeScores(encoded, wishes) {
  winnerCount(wishes);
  const byteLength = Number(wishes) * 2;
  requireThat(typeof encoded === 'string' && encoded.length === 4 * Math.ceil(byteLength / 3), 'Invalid score length');
  const bytes = Buffer.from(encoded, 'base64');
  requireThat(bytes.length === byteLength && bytes.toString('base64') === encoded, 'Invalid canonical base64 scores');
  return Array.from({ length: Number(wishes) }, (_, index) => {
    const packed = bytes.readUInt16BE(index * 2);
    const s = packed >> 10;
    const o = (packed >> 5) & 31;
    const i = packed & 31;
    requireThat(s <= 40 && o <= 30 && i <= 30, 'Invalid score range');
    return [s, o, i];
  });
}

function reportEnvelope(fields, taskKey, scores) {
  requireThat(TASK_KEYS.includes(taskKey), 'Unknown judge task key');
  return { schema: REPORT_SCHEMA, ...attemptContext(fields), taskKey, scores };
}

export function encodeReport(fields, taskKey, scores) {
  const encoded = encodeScores(scores);
  requireThat(BigInt(scores.length) === uint(fields.wishes), 'Report does not score every wish');
  const json = JSON.stringify(reportEnvelope(fields, taskKey, encoded));
  requireThat(Buffer.byteLength(json) <= MAX_REPORT_BYTES, 'Report too large');
  return json;
}

export function decodeReport(report, fields, taskKey) {
  requireThat(typeof report === 'string' || report instanceof Uint8Array, 'Expected report JSON or bytes');
  requireThat(Buffer.byteLength(report) <= MAX_REPORT_BYTES, 'Report too large');
  const text = typeof report === 'string' ? report : strictUtf8.decode(report);
  const parsed = JSON.parse(text);
  requireThat(parsed !== null && typeof parsed === 'object', 'Expected a report object');
  // Judges write files: a trailing newline or pretty-printing must not waste an accepted report. No field
  // can contain whitespace, so removing it leaves exactly one canonical text, duplicate keys still refused.
  requireThat(text.replace(/[\t\n\r ]+/g, '') === JSON.stringify(reportEnvelope(fields, taskKey, parsed.scores)),
    'Report envelope mismatch');
  return decodeScores(parsed.scores, fields.wishes);
}

// Evidence is normalized by an authenticated service adapter before calling.
// Never copy the row identity, accepted state, or terminal proof from report JSON.
export function evaluateGoal(fields, projection, evidence) {
  const { admission, items, terminalFailure } = evidence;
  const goal = goalHexToUuid(fields.goal);
  const digest = projectionHash(projection);
  const context = attemptContext(fields);
  const { schema, wishes, ...projectedContext } = projection;
  requireThat(schema === PROJECTION_SCHEMA, 'Wrong projection schema');
  requireThat(isDeepStrictEqual(projectedContext, context) && wishes.length === Number(uint(fields.wishes)),
    'Projection does not match attempt');
  if (admission == null) return { status: 'pending' };
  const expected = buildGoal(admission.projectionUrl, digest);
  requireThat(admission.jobId === goal && isDeepStrictEqual(admission.body, expected), 'Wrong admitted Goal or template');

  try {
    const tasks = new Set();
    const tokens = new Set();
    const agents = new Set();
    const totals = Array(wishes.length).fill(0);
    requireThat(Array.isArray(items) && items.length <= TASK_KEYS.length, 'Unexpected Goal items');
    for (const item of items) {
      requireThat(item.jobId === goal && TASK_KEYS.includes(item.key) && !tasks.has(item.key), 'Wrong or duplicate Goal task');
      tasks.add(item.key);
      if (item.state !== 'accepted' || item.report == null || item.seat == null) continue;
      const tokenId = uint(item.seat?.tokenId);
      const agentId = uint(item.seat?.agentId);
      requireThat(!tokens.has(tokenId) && !agents.has(agentId), 'Judge seats and agents must both be unique');
      tokens.add(tokenId);
      agents.add(agentId);
      decodeReport(item.report, fields, item.key).forEach(([s, o, i], index) => { totals[index] += s + o + i; });
    }
    if (agents.size === TASK_KEYS.length) {
      const winners = totals.map((sum, index) => ({ id: index + 1, sum }))
        .sort((a, b) => b.sum - a.sum || a.id - b.id).slice(0, winnerCount(wishes.length));
      const words = answerWords(winners.map(({ id }) => id), wishes.length);
      return { status: 'complete', winners, words, answer: encodeAnswer(words, wishes.length) };
    }
  } catch (error) {
    if (!(error instanceof TypeError || error instanceof SyntaxError) || terminalFailure == null) throw error;
  }

  if (terminalFailure == null) return { status: 'pending' };
  requireThat(terminalFailure.jobId === goal && typeof terminalFailure.reference === 'string' &&
    terminalFailure.reference.length > 0, 'Terminal proof must be bound to the Goal');
  const words = failureWords(wishes.length);
  return { status: 'failed', words, answer: encodeAnswer(words, wishes.length) };
}
