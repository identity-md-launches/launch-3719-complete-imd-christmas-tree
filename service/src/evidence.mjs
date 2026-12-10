// The production adapter behind judging/aggregate: turns the IMD public record of one Goal into the
// normalised evidence the aggregator checks. Anything missing or contradictory throws; nothing is filled in.
import { aggregateFromService } from '../../judging/aggregate/index.mjs';
import { goalHexToUuid, TASK_KEYS } from '../../judging/protocol/index.mjs';
import { ensure } from './util.mjs';

const same = (a, b) => a && b && String(a.tokenId) === String(b.tokenId) && String(a.agentId) === String(b.agentId);

/** The one accepted submission behind a Goal item, with the seat the plane recorded on that submission. */
export function matchSubmission(item, submissions) {
  const mine = submissions.filter(s => s.nodeKey === item.id && s.accepted === true);
  ensure(mine.length === 1, 'submission_ambiguous', `${item.key} has ${mine.length} accepted submissions`, 502);
  const [s] = mine;
  ensure(s.hash === item.result && s.attempt === item.attempt, 'submission_version', `${item.key} is not the accepted version`, 502);
  ensure(same(s.seat, item.seat), 'identity_mismatch', `${item.key} names different agents in two records`, 502);
  const file = item.files?.filter(f => f.name === 'result') ?? [];
  const artifact = s.artifacts?.filter(a => a.name === 'result') ?? [];
  ensure(file.length === 1 && artifact.length === 1 && file[0].hash === artifact[0].hash && file[0].bytes === artifact[0].bytes,
    'artifact_mismatch', `${item.key} lists different report files in two records`, 502);
  return { submission: s, artifact: artifact[0] };
}

export function adapter({ imd, snapshot, admission }) {
  return async (goalHex, publicGoal) => {
    const jobId = goalHexToUuid(goalHex);
    ensure(admission?.jobId === jobId, 'goal_unknown', 'The bound Goal was not admitted through this service', 409);
    const record = await imd.submissions(jobId);
    ensure(record.jobId === jobId && Array.isArray(record.submissions) && record.submissions.length === record.count, 'submissions_incomplete', 'The submission list is incomplete', 502);
    const accepted = [];
    for (const item of publicGoal.pages.flatMap(p => p.response.items)) {
      ensure(TASK_KEYS.includes(item.key), 'unexpected_item', `Unexpected Goal item ${item.key}`, 502);
      const { submission, artifact } = matchSubmission(item, record.submissions);
      const bytes = await imd.artifact(artifact.hash);
      accepted.push({
        jobId, key: item.key, itemId: item.id, attempt: submission.attempt, result: submission.hash,
        seat: { tokenId: String(submission.seat.tokenId), agentId: String(submission.seat.agentId) },
        contentSha256: artifact.hash, reportBase64: bytes.toString('base64'),
        submissionReference: `${imd.origin}/jobs/${jobId}/submissions#${submission.hash}`,
        identityReference: `${imd.origin}/reviews/${submission.hash}.json`,
      });
    }
    const { evidence, fields } = snapshot;
    return {
      fields, admission, accepted,
      chainReference: `ethereum:${fields.chain}:${evidence.lastBefore.number}:${evidence.lastBefore.hash}`,
      snapshot: { ...evidence, paidWishes: evidence.paidWishes.map(({ id, buyer, slot, wishBytes }) => ({ id, buyer, slot, wishBytesHex: wishBytes.toString('hex') })) },
    };
  };
}

/**
 * The panel that verified must not contain a judge. IMD offers no way to ask for that, so it is checked afterwards
 * from the public member list, and an overlapping or incomplete panel is refused.
 */
export async function checkSeparation({ imd, goalJobId, oracleRequestId, panelSize }) {
  const [{ submissions }, { id, members }] = [await imd.submissions(goalJobId), await imd.oracle(oracleRequestId)];
  const judges = new Set(submissions.filter(s => s.accepted === true).map(s => String(s.seat?.tokenId)));
  const panel = new Set((members ?? []).map(m => String(m.tokenId)));
  ensure(id === oracleRequestId && members?.length === panelSize && panel.size === panelSize && !panel.has('undefined') && !judges.has('undefined'),
    'panel_unverified', 'The public panel list is incomplete, so the panel cannot be shown to be separate from the judges', 409);
  const both = [...panel].filter(t => judges.has(t));
  ensure(!both.length, 'panel_overlap', `${both.length} judge seats also sat on the verification panel. Nothing is proposed.`, 409);
  return { judges: judges.size, panel: panel.size, shared: 0 };
}

const ENDED = ['completed', 'blocked', 'failed', 'cancelled'];

/**
 * pending: keep waiting. complete: 50 verified reports and a ranking. unusable: the Goal ended without a
 * valid verdict. "unusable" is only what we read; the oracle panel decides and signs whether it failed.
 */
export async function collect({ imd, snapshot, admission }) {
  const jobId = goalHexToUuid(snapshot.fields.goal);
  const goal = await imd.goal(jobId);
  const items = goal.items ?? {};
  const progress = { jobId, state: goal.state, accepted: items.accepted, total: items.total, running: items.running, failed: items.failed };
  if (items.total !== 50 || items.accepted !== 50) {
    return ENDED.includes(goal.state) ? { status: 'unusable', progress, reason: `The Goal ended ${goal.state} with ${items.accepted} of 50 reports` } : { status: 'pending', progress };
  }
  try {
    const result = await aggregateFromService(snapshot.fields.goal, adapter({ imd, snapshot, admission }), imd.fetchPublic);
    return { status: 'complete', progress, result };
  } catch (error) {
    // An outage, a refusal or a garbled answer is never evidence that the Goal failed.
    if (error.status === 503 || ['imd_unreachable', 'imd_refused', 'imd_malformed'].includes(error.code)) throw error;
    return { status: 'unusable', progress, reason: error.message };
  }
}
