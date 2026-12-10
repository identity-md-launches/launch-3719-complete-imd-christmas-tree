// Complete request bodies, measured as the exact UTF-8 bytes that go on the wire. The API refuses a body
// over 16 KiB with 413; one that does not fit is refused here, whole. Tasks are never dropped or shortened.
import { buildGoal, oracleRequest, TASK_KEYS } from '../../judging/protocol/index.mjs';
import { ensure, UUID } from './util.mjs';

export const LIMITS = Object.freeze({
  bodyBytes: 16_384, items: 50, objective: 3000, brief: 3000, varValue: 1000, itemKey: 40, workers: 50, outputMin: 1000, outputMax: 64_000,
});

export function envelope(requestKey, action, input) {
  ensure(UUID.test(requestKey), 'invalid_request_key', 'requestKey must be a UUID', 400);
  const body = JSON.stringify({ requestKey, action, input });
  const bytes = Buffer.byteLength(body, 'utf8');
  ensure(bytes <= LIMITS.bodyBytes, 'envelope_too_large', `The ${action} body is ${bytes} UTF-8 bytes; the API takes at most ${LIMITS.bodyBytes}`, 413, { bytes, limit: LIMITS.bodyBytes });
  return { body, bytes };
}

/** Every documented goal.start limit, plus the lowercase var names the live schema enforces. */
export function checkGoal(input) {
  const bad = (ok, message) => ensure(ok, 'invalid_goal', message, 500);
  bad(input.objective.length >= 1 && input.objective.length <= LIMITS.objective, 'Objective length');
  bad(input.items.length === TASK_KEYS.length && input.items.length <= LIMITS.items, 'A Goal needs exactly 50 judging tasks');
  bad(input.items.every((item, i) => item.key === TASK_KEYS[i]), 'Judging tasks must be judge-01 to judge-50 in order');
  bad(new Set(input.items.map(i => i.key)).size === 50 && input.items.every(i => /^[a-z0-9-]+$/.test(i.key) && i.key.length <= LIMITS.itemKey), 'Item keys');
  bad(input.workers >= 1 && input.workers <= LIMITS.workers, 'Workers');
  bad(input.output.format === 'json' && input.output.maxBytes >= LIMITS.outputMin && input.output.maxBytes <= LIMITS.outputMax, 'Output limits');
  for (const { key, vars } of input.items) {
    bad(Object.entries(vars).every(([name, v]) => /^[a-z]+$/.test(name) && typeof v === 'string' && v.length <= LIMITS.varValue), `Vars of ${key}`);
    const filled = input.brief.replace(/{{(\w+)}}/g, (_, name) => { bad(name in vars, `Unfilled placeholder ${name}`); return vars[name]; });
    bad(filled.length <= LIMITS.brief, `Filled brief of ${key}`);
  }
  return input;
}

export function goalEnvelope(requestKey, projectionUrl, projectionHash) {
  const input = checkGoal(buildGoal(projectionUrl, projectionHash));
  return { input, ...envelope(requestKey, 'goal.start', input) };
}

export function oracleEnvelope(requestKey, fields, window, panel) {
  const input = oracleRequest(fields, window, panel);
  return { input, ...envelope(requestKey, 'oracle.request', input) };
}
