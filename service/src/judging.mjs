// The judging state machine. One live order per (contract, round, attempt, step):
//   goal:   created > quoted > approved > payment_signed > submitting > processing > admitted
//   oracle: the same, then the panel's signed answer is verified and a settlement is simulated
// A request leaves the "live" set only when IMD itself says the order is unpaid and over, so an unknown
// outcome always blocks a second order.
import { randomUUID } from 'node:crypto';
import { goalHexToUuid, goalUuidToHex, TASK_KEYS } from '../../judging/protocol/index.mjs';
import { simulateSettlement, verifyAttestation } from './attestation.mjs';
import { goalEnvelope, oracleEnvelope } from './envelope.mjs';
import { checkSeparation, collect, NO_PROVENANCE_SOURCE } from './evidence.mjs';
import { bindProposal, startProposal } from './owner.mjs';
import { approveQuote, checkQuote, feeView, preparePayment, submission } from './payment.mjs';
import { canon, ensure, fail, json, lower, secret, ServiceError } from './util.mjs';

const BIND_WINDOW = 3600, BIND_MARGIN = 900;
const RESENDABLE = ['submitting', 'processing'];
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

export function createJudging({ config, chain, imd, store, provenance = NO_PROVENANCE_SOURCE, now = () => Math.floor(Date.now() / 1000) }) {
  const locks = new Map();
  /** One step at a time per key, inside this process. The journal's compare-and-set covers the rest. */
  const locked = async (key, fn) => {
    const prev = locks.get(key) ?? Promise.resolve();
    const run = prev.catch(() => {}).then(fn);
    locks.set(key, run);
    try { return await run; } finally { if (locks.get(key) === run) locks.delete(key); }
  };
  const scope = (fields, step) => `${fields.chain}:${fields.contract}:${fields.round}:${fields.attempt}:${step}`;
  const find = id => store.get(id) ?? fail('unknown_request', 'No such judging request', 404);

  /** What a caller may see. Tokens, signatures and stored request bytes stay here. */
  const view = r => ({
    id: r.id, step: r.step, status: r.status, attempt: r.fields.attempt, requestKey: r.requestKey, envelopeBytes: r.envelopeBytes,
    payer: r.payer ?? null, fee: r.quote ? feeView(r.quote, config) : null,
    paymentTypedData: r.status === 'approved' ? r.prepared.typedData : null,
    approvalTypedData: r.status === 'payment_signed' ? r.approval.typedData : null,
    payment: r.paymentStatus ?? null, jobId: r.jobId ?? null, oracleRequestId: r.oracleRequestId ?? null, problem: r.problem ?? null,
    ownerTransaction: r.step === 'goal' && r.status === 'admitted' ? bindProposal(config, r.jobId) : null,
  });

  async function open(snap, step, build) {
    const key = scope(snap.fields, step);
    return locked(key, async () => {
      const live = store.active(key);
      if (live) {
        const settled = await settleOrder(live);
        if (settled.active) return view(settled);
      }
      const id = randomUUID(), requestKey = randomUUID();
      const { input, body, bytes, extra } = build(requestKey);
      // Persist the key, token and exact bytes first: a crash after this line repeats the same quote.
      const { request } = store.create({ id, scope: key, status: 'created', step, action: step === 'goal' ? 'goal.start' : 'oracle.request', requestKey, token: secret(),
        input, body, envelopeBytes: bytes, fields: snap.fields, ...extra });
      return view(await settleOrder(request));
    });
  }

  /** Anyone may call this after the cutoff. It never charges: it returns the next step and, if any, its fee. */
  async function request() {
    const snap = await chain.snapshot();
    ensure(!snap.settled, 'already_settled', 'This round is settled');
    if (!snap.started) return { status: 'awaiting_owner_start', wishes: snap.fields.wishes, ownerTransaction: startProposal(config) };
    if (!snap.bound) {
      ensure(config.publicOrigin, 'projection_host_missing', 'No public HTTPS host is configured for the projection, so judges could not read it', 503);
      const live = store.active(scope(snap.fields, 'goal'));
      ensure(live || now() + BIND_MARGIN < snap.attempt.startedAt + BIND_WINDOW, 'bind_window_too_short', 'Too little of the one-hour bind window is left to pay safely. Void the attempt when it expires, then start again.');
      await chain.assertCanonical(snap);
      store.putBlob('projection', Buffer.from(snap.document), snap.projectionHash.slice(2));
      const url = `${config.publicOrigin}/v1/projections/${snap.projectionHash.slice(2)}.json`;
      return open(snap, 'goal', key => ({ ...goalEnvelope(key, url, snap.projectionHash), extra: { projectionUrl: url, projectionHash: snap.projectionHash } }));
    }
    const found = await results(snap);
    if (found.status === 'pending') return { status: 'judging', progress: found.progress, provenance: found.provenance ?? null, evidence: found.evidence ?? null };
    // A failure verdict needs a supported terminal-failure record first. Until IMD documents one, no fee is quoted.
    if (found.status !== 'complete' && !config.terminalFailureSupported) {
      return { status: 'failure_unverified', progress: found.progress, reason: found.reason,
        missing: 'IMD documents no final Goal state that rules out a later verdict, so a failure cannot be put to the panel.' };
    }
    const window = { fromBlock: config.deployBlock, toBlock: snap.evidence.lastBefore.number };
    return open(snap, 'oracle', key => ({ ...oracleEnvelope(key, snap.fields, window), extra: { window } }));
  }

  /** Moves an order as far as it can go without a wallet, reading IMD's own record wherever an answer was lost. */
  async function settleOrder(r) {
    if (r.status === 'created') {
      let order;
      try { order = (await imd.quote(r.token, r.body)).order; } // same key and bytes: a replay returns the same order
      catch (error) {
        if (error.detail?.ambiguous || error.status === 503) throw error;
        return store.move(r.id, 'created', 'refused', { problem: error.detail ?? error.message }, { active: false, event: { error: error.message } });
      }
      checkQuote(order.quote, config, r.action, now());
      ensure(order.id === order.quote.id, 'quote_mismatch', 'The order and quote IDs differ', 502);
      return store.move(r.id, 'created', 'quoted', { orderId: order.id, quote: order.quote }, { event: { orderId: order.id, amount: order.quote.payment.amount } });
    }
    if (['quoted', 'approved', 'payment_signed', 'payment_rejected'].includes(r.status)) {
      // Nothing was submitted, so an expired quote here cannot have been paid through this service. IMD must agree.
      if (r.quote.expiresAt > now()) return r;
      const o = await imd.order(r.token, r.orderId);
      ensure(!o.payment?.paid && ['quoted', 'expired'].includes(o.status), 'reconcile_needed', `IMD reports this unpaid order as ${o.status}`, 503);
      return store.move(r.id, r.status, 'expired', {}, { active: false, event: { order: o.status } });
    }
    if (RESENDABLE.includes(r.status)) return reconcile(r);
    if (r.status === 'admitted' && r.step === 'oracle') return refreshOracle(r);
    return r;
  }

  async function reconcile(r) {
    const o = await imd.order(r.token, r.orderId);
    const paymentStatus = o.payment ? { status: o.payment.status, paid: !!o.payment.paid, transactionHash: o.payment.transactionHash ?? null } : null;
    const paid = !!o.payment?.paid || !!o.payment?.transactionHash;
    if (o.status === 'admitted') return admit(r, o, paymentStatus);
    if (o.status === 'payment_failed' && !paid) return store.move(r.id, RESENDABLE, 'payment_failed', { paymentStatus }, { active: false, event: { order: o.status } });
    if (o.status === 'expired' && !paid) return store.move(r.id, RESENDABLE, 'expired', { paymentStatus }, { active: false, event: { order: o.status } });
    if (o.status === 'quoted') {
      // Never seen by IMD. Resend the identical bytes only if the first submit's checks still hold; otherwise hold
      // the order as it is (outcome unknown, no new charge) until IMD expires it or an operator acts.
      if (r.quote.expiresAt <= now()) return r;
      const held = await resendBlocked(r);
      if (held) return store.move(r.id, RESENDABLE, r.status, { problem: { unknownOutcome: true, held } }, { event: { held } });
      return send(r);
    }
    return store.move(r.id, RESENDABLE, 'processing', { paymentStatus }, { event: r.status === 'submitting' ? { order: o.status } : {} });
  }

  /** The same gates as the first submit: paid actions on, the same canonical attempt, enough bind window left. */
  async function resendBlocked(r) {
    if (!config.paidActionsEnabled) return 'paid_actions_disabled';
    let snap;
    try { snap = await chain.snapshot(); await chain.assertCanonical(snap); }
    catch (error) { return `chain_unverified: ${error.code ?? error.message}`; }
    if (canon(JSON.parse(json(snap.fields))) !== canon(JSON.parse(json(r.fields)))) return 'attempt_changed';
    if (r.step === 'goal' && !(now() + BIND_MARGIN < snap.attempt.startedAt + BIND_WINDOW)) return 'bind_window_too_short';
    return null;
  }

  async function admit(r, o, paymentStatus) {
    const result = o.admission?.result ?? {};
    ensure(o.admission?.action === r.action, 'admission_mismatch', 'IMD admitted another action for this order', 502);
    if (result.kind === 'refused') {
      // Paid and refused. Never repeated automatically: the requester and IMD settle the fee first.
      return store.move(r.id, RESENDABLE, 'refused_after_payment', { paymentStatus, problem: result.problems ?? result }, { event: { result } });
    }
    if (r.step === 'goal') {
      ensure(result.kind === 'goal' && result.orchestrated === false && result.items === TASK_KEYS.length, 'admission_mismatch', 'The admitted Goal is not the fixed 50-judge Goal', 502, { result });
      goalUuidToHex(result.jobId);
      const goal = await imd.goal(result.jobId);
      ensure(goal.jobId === result.jobId && goal.orchestrated === false && goal.items?.total === TASK_KEYS.length && goal.objective === r.input.objective, 'admission_mismatch', 'The public Goal differs from the one that was paid for', 502);
      return store.move(r.id, RESENDABLE, 'admitted', { paymentStatus, jobId: result.jobId }, { jobId: result.jobId, event: { jobId: result.jobId } });
    }
    ensure(result.kind === 'oracle' && result.requestId && result.jobId, 'admission_mismatch', 'The admission is not an oracle request', 502, { result });
    return store.move(r.id, RESENDABLE, 'admitted', { paymentStatus, jobId: result.jobId, oracleRequestId: result.requestId }, { jobId: result.jobId, event: { requestId: result.requestId } });
  }

  const OVER = ['disagreed', 'blocked', 'mismatch', 'refused', 'failed'];
  /** Frees the oracle step for a new paid request only when the old one ended unsigned or its signature expired. */
  async function refreshOracle(r) {
    const q = await imd.oracle(r.oracleRequestId);
    ensure(q.id === r.oracleRequestId, 'oracle_mismatch', 'IMD returned another oracle request', 502);
    if (OVER.includes(q.status)) return store.move(r.id, 'admitted', 'ended_unsigned', { problem: { status: q.status, failure: q.failure ?? null } }, { active: false, event: { status: q.status } });
    if (q.status === 'attested' && Number((await imd.attestation(r.oracleRequestId)).message.expiresAt) < now()) {
      return store.move(r.id, 'admitted', 'attestation_expired', {}, { active: false, event: {} });
    }
    return r;
  }

  const paidAllowed = () => ensure(config.paidActionsEnabled, 'paid_actions_disabled', 'Paid requests are switched off on this service. No fee can be approved or charged.', 403);

  /** The requester repeats the exact fee they were shown. Anything else is refused and nothing is signed. */
  const approve = (id, { payer, fee } = {}) => locked(id, async () => {
    paidAllowed();
    const r = await settleOrder(find(id));
    ensure(ADDRESS.test(payer ?? ''), 'invalid_payer', 'payer must be the address that will sign', 400);
    const shown = r.quote && feeView(r.quote, config);
    ensure(shown && fee && ['amount', 'asset', 'payTo', 'network', 'quoteHash'].every(k => fee[k] === shown[k]), 'fee_not_approved', 'Approve the exact fee shown: amount, token, recipient, network and quote', 400);
    ensure(r.status === 'quoted', 'wrong_state', `This request is ${r.status}`);
    const prepared = await preparePayment(await imd.challenge(r.token, r.orderId), r.quote, payer, r.input);
    return view(store.move(id, 'quoted', 'approved', { payer: lower(payer), prepared }, { event: { payer: lower(payer), amount: shown.amount } }));
  });

  const signPayment = (id, { signature } = {}) => locked(id, async () => {
    paidAllowed();
    const r = find(id);
    ensure(r.status === 'approved', 'wrong_state', `This request is ${r.status}`);
    const approval = await approveQuote(r.prepared, r.quote, r.payer, signature);
    return view(store.move(id, 'approved', 'payment_signed', { approval }, { event: {} }));
  });

  const submit = (id, { quoteSignature } = {}) => locked(id, async () => {
    paidAllowed();
    const r = find(id);
    if (!['payment_signed'].includes(r.status)) return view(await settleOrder(r)); // a repeated click reconciles
    ensure(r.quote.expiresAt > now(), 'quote_expired', 'The quote expired before it was submitted. Nothing was charged.', 410);
    // Between the quote and now the chain may have moved. Do not buy a Goal that can no longer be bound.
    const snap = await chain.snapshot();
    ensure(canon(JSON.parse(json(snap.fields))) === canon(JSON.parse(json(r.fields))), 'attempt_changed', 'The onchain attempt changed since this quote. Nothing was charged.');
    if (r.step === 'goal') ensure(now() + BIND_MARGIN < snap.attempt.startedAt + BIND_WINDOW, 'bind_window_too_short', 'Too little of the bind window is left to pay safely. Nothing was charged.');
    const wire = await submission(r.approval, r.payer, quoteSignature);
    return view(await send(store.move(id, 'payment_signed', 'submitting', { wire }, { event: {} })));
  });

  async function send(r) {
    try { await imd.submit(r.token, r.orderId, r.wire.header, r.wire.body); }
    catch (error) {
      if (!(error instanceof ServiceError)) throw error;
      // Whatever came back, the order record decides. Report "unknown" only if that cannot be read either.
      const after = await imd.order(r.token, r.orderId).catch(() => null);
      if (!after || after.status === 'quoted') {
        const hard = after && !error.detail?.ambiguous && error.detail?.status < 500;
        if (hard) return store.move(r.id, RESENDABLE, 'payment_rejected', { problem: error.detail }, { event: { error: error.detail } });
        return store.move(r.id, RESENDABLE, 'submitting', { problem: { unknownOutcome: true } }, { event: { unknown: true } });
      }
    }
    return reconcile2(store.get(r.id));
  }
  const reconcile2 = async r => {
    const o = await imd.order(r.token, r.orderId).catch(() => null);
    return !o || o.status === 'quoted' ? r : reconcile(r);
  };

  async function results(given) {
    const snap = given ?? await chain.snapshot();
    ensure(snap.bound, 'not_bound', 'No judging Goal is bound yet');
    const goal = store.active(scope(snap.fields, 'goal'));
    ensure(goal?.status === 'admitted' && goalUuidToHex(goal.jobId) === snap.fields.goal, 'goal_unknown', 'The bound Goal was not admitted through this service, so its provenance cannot be verified');
    await chain.assertCanonical(snap);
    const found = await collect({ imd, snapshot: snap, provenance, admission: { jobId: goal.jobId, projectionUrl: goal.projectionUrl, body: goal.input, reference: `imd-order:${goal.orderId}` } });
    if (found.status === 'complete') found.packageSha256 = store.putBlob('results', Buffer.from(json(found.result)));
    return found;
  }

  /** The signed outcome, verified against our own recomputation, then simulated. Never sent from here. */
  async function settlement() {
    const snap = await chain.snapshot();
    ensure(!snap.settled, 'already_settled', 'This round is settled');
    ensure(snap.bound, 'not_bound', 'No judging Goal is bound yet');
    const oracle = store.active(scope(snap.fields, 'oracle'));
    ensure(oracle?.status === 'admitted', 'no_oracle_request', 'No verdict has been requested from the oracle panel');
    const found = await results(snap);
    ensure(found.status !== 'pending', 'verdict_pending', 'Judging has not finished');
    const raw = await imd.attestation(oracle.oracleRequestId).catch(error => {
      if (error.detail?.error === 'not_attested') fail('verdict_pending', 'The oracle panel has not signed yet');
      throw error;
    });
    const checked = await verifyAttestation(raw, { snapshot: snap, window: oracle.window, request: { requestId: oracle.oracleRequestId, jobId: oracle.jobId },
      expected: found.result?.answer ?? null, now: now() });
    const separation = await checkSeparation({ imd, goalJobId: goalHexToUuid(snap.fields.goal), oracleRequestId: oracle.oracleRequestId, panelSize: checked.message.panelSize });
    await chain.assertCanonical(snap);
    return { outcome: checked.outcome, separation, winners: found.result?.winners ?? [], packageSha256: found.packageSha256 ?? null,
      transaction: await simulateSettlement(chain, config, checked.message, raw.signature) };
  }

  return {
    request, approve, signPayment, submit, results, settlement,
    get: id => locked(id, async () => view(await settleOrder(find(id)))),
    /** Run at start-up and on a timer: finishes or reconciles every live order. Never signs, quotes anew or pays. */
    async recover() {
      const out = [];
      for (const r of store.open()) {
        if (r.status === 'refused_after_payment') { out.push({ id: r.id, status: r.status }); continue; }
        try { out.push({ id: r.id, status: (await locked(r.id, () => settleOrder(store.get(r.id)))).status }); }
        catch (error) { out.push({ id: r.id, status: r.status, waiting: error.code ?? error.message }); }
      }
      return out;
    },
  };
}
