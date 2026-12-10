// What must be true before sales may open. Facts this process can check are checked now; the rest carry the
// evidence that was found and the capability that is missing. `salesAuthorized` is never derived here.
import { goalEnvelope } from './envelope.mjs';
import { frozenRulesHash } from '../../judging/protocol/index.mjs';
import { randomUUID } from 'node:crypto';

export const FIXED_GATES = [
  { id: 'goal-admission', label: 'Paid 50-judge Goal opens and returns complete reports', status: 'unverified',
    evidence: 'The free POST /requests/check accepts the exact 50-task body. No quote, payment or Goal was made: this release has no fee approval.',
    missing: 'One fee-approved rehearsal of goal.start with this template, through to 50 accepted report files.' },
  { id: 'distinct-judges', label: 'Fifty different agents per Goal', status: 'unverified',
    evidence: 'One public 50-item Goal (f0dc4094-b777-4a62-b803-ad13a67e1523) had 50 distinct seats and 50 distinct agents. The adapter refuses any repeat.',
    missing: 'A documented goal.start option or guarantee that all 50 items go to different seats. A repeat makes the whole attempt unusable.' },
  { id: 'judge-provenance', label: 'Judge identity at submission time', status: 'unverified',
    evidence: 'GET /jobs/:id/submissions carries the seat, agent and file hashes of each accepted submission, and GET /goals/:id/items repeats them. The adapter requires both to match.',
    missing: 'A documented statement that the seat on a submission is the one held when it was accepted, or a receipt onchain before settlement. The sample Goal’s WorkRegistry receipt was still queued five days later.' },
  { id: 'terminal-failure', label: 'Authenticated judging failure', status: 'missing',
    evidence: 'The API reports job states without a signature. The contract only accepts a signed all-ff answer.',
    missing: 'A documented final Goal state that rules out a later verdict, and proof the oracle panel signs the all-ff answer.' },
  { id: 'oracle-panel', label: 'Oracle panel of at least 50 matching seats', status: 'unverified',
    evidence: 'Of 9,140 public attestations, 35 answer bytes32[] and all 35 were read. The largest such panel had 70 seats and quorum 49 on chain evidence; none reached the contract minimum of 50 matching seats with panel evidence.',
    missing: 'One fee-approved oracle.request with this question, 75 seats and quorum 50, that ends attested.' },
  { id: 'panel-separation', label: 'Judges kept apart from the verification panel', status: 'missing',
    evidence: 'Judging is goal.start and verification is a separate oracle.request with its own panel job. After signing, the service reads the public panel list and refuses a verdict if any judge sat on it. That cannot prevent an overlap: if seats are drawn at random from about 900 online agents, a 75-seat panel would nearly always include one of 50 judges.',
    missing: 'A documented way to exclude the 50 judges’ seats from the oracle panel. The oracle body has no such field.' },
  { id: 'signer-continuity', label: 'Oracle signer and renewal', status: 'missing',
    evidence: 'GET /oracle/requests names attester 0x5598aa9146215bc13eb26f2c692ad1461fd32982, and it signed every public attestation read. validForSeconds is at most 30 days; a new oracle.request is the only documented way to get a fresh signature.',
    missing: 'A written commitment that this signer stays available, with notice of rotation. The contract freezes the signer when sales open, so a rotation would lock the gifts.' },
  { id: 'service-hosting', label: 'Hosted judging service', status: 'missing',
    evidence: 'The service in service/ runs and is tested locally. IMD hosting serves a static export from IPFS.',
    missing: 'A supported host for a long-running HTTPS process with a persistent disk, and its public address. No service URL exists.' },
];

export async function readiness({ config, chain, imd }) {
  const gates = [];
  const check = async (id, label, fn) => {
    try { gates.push({ id, label, status: 'verified', evidence: await fn(), missing: null }); }
    catch (error) { gates.push({ id, label, status: 'unverified', evidence: null, missing: `${error.code ?? 'error'}: ${error.message}` }); }
  };
  let live = null;
  await check('contract', 'Contract code, owner and chain', async () => {
    live = await chain.status();
    return `Runtime ${config.runtimeCodeHash} and owner match at finalized block ${live.block.number} (${live.block.hash}).`;
  });
  await check('goal-body', 'Fifty-task Goal body', async () => {
    const { input, bytes } = goalEnvelope(randomUUID(), `${config.siteOrigins[0]}/v1/projections/${'ab'.repeat(32)}.json`, '0x' + 'ab'.repeat(32));
    const out = await imd.check('goal.start', input);
    if (out.blockers?.length !== 0 || out.goal?.items?.length !== 50) throw new Error(`IMD would refuse it: ${JSON.stringify(out.blockers).slice(0, 200)}`);
    return `${bytes} UTF-8 bytes of 16,384 with requestKey, all 50 tasks, and no blockers from IMD’s free check.`;
  });
  gates.push(...FIXED_GATES);
  const termsSet = live && live.rulesHash === frozenRulesHash(config.observedAttester);
  gates.push({ id: 'onchain-terms', label: 'Judging terms set by the owner', status: termsSet ? 'verified' : 'missing',
    evidence: live ? `rulesHash is ${live.rulesHash}.` : null, missing: termsSet ? null : 'Owner review and setJudgingTerms, only after every other gate is verified.' });
  return { schema: 'imd-tree-readiness-v1', checkedAt: new Date().toISOString(), block: live?.block ?? null,
    ready: gates.every(g => g.status === 'verified'), salesAuthorized: false, serviceUrl: config.publicOrigin, gates };
}
