// Request judging through the service in service/. The browser never sees an order token and never builds a
// payment: the service returns what to sign, the visitor's own wallet signs it, and every fee is on screen
// before the button that approves it. With no hosted service this shows that, and nothing else.
import { useCallback, useEffect, useRef, useState } from "react";
import type { WalletClient } from "viem";
import type { Runtime } from "../config";
import { explainError, formatUtc, short } from "../lib";

interface Fee { amount: string; display: string; asset: string; payTo: string; network: string; expiresAt: number; quoteHash: string; networkGas: string }
interface OrderView {
  id?: string; step?: "goal" | "oracle"; status: string; payer?: string | null; fee?: Fee | null;
  paymentTypedData?: unknown; approvalTypedData?: unknown; jobId?: string | null; payment?: { transactionHash: string | null } | null;
  progress?: { accepted?: number; total?: number }; oracleRequestId?: string | null;
  provenance?: { status: string; missing?: string } | null; reason?: string; missing?: string;
}
interface ResultsView {
  status: "pending" | "complete" | "unusable"; reason: string | null; provenance: { status: string; missing?: string; distinctAgents?: number } | null;
  evidencePath: string | null; packageSha256: string | null; winners: Rank[]; ranking: Rank[]; progress?: { accepted?: number; total?: number };
}
interface Rank { id: number; numerator: number; denominator: number }
interface SettlementView {
  outcome: "verdict" | "failure"; separation: { judges: number; panel: number; shared: number }; packageSha256: string | null;
  transaction: { chainId: number; to: string; value: string; data: string; description: string };
}

const STEP = { goal: "Open the 50-judge Goal", oracle: "Ask the verification panel" } as const;
const STATUS: Record<string, string> = {
  awaiting_owner_start: "Waiting for the owner to start the judging attempt. No fee is due yet.",
  judging: "Pending: judging has not finished, or its evidence is not yet verifiable. Nothing to pay now.",
  failure_unverified: "Pending: the judging Goal ended without a usable verdict, and IMD documents no final failure record to put to the panel. No fee is quoted.",
  quoted: "Review the fee below. Nothing is charged until you sign.",
  approved: "Sign the payment in your wallet.",
  payment_signed: "Sign the approval of that payment in your wallet.",
  submitting: "Sent. The outcome is not known yet, so do not pay again. Checking…",
  processing: "Payment received. Waiting for IMD to open the job.",
  admitted: "Paid and opened.",
  payment_rejected: "IMD did not take the payment. Nothing was charged. Wait for the quote to expire, then ask again.",
  payment_failed: "The payment failed and nothing was charged. You can ask for a new quote.",
  expired: "The quote expired and nothing was charged. You can ask for a new one.",
  refused: "IMD refused the request. Nothing was charged.",
  refused_after_payment: "IMD took the payment but refused the job. Do not pay again. Contact the site owner with the request ID.",
};

export async function callService<T>(base: string, path: string, body?: unknown, fetcher: typeof fetch = fetch): Promise<T> {
  const res = await fetcher(base + path, body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => null) as (T & { message?: string }) | null;
  if (!res.ok || !data) throw new Error(data?.message ?? `The judging service answered ${res.status}.`);
  return data;
}

const score = (r: Rank) => (r.numerator / r.denominator).toFixed(2);

/** The verified ranking, its evidence and the simulated settlement. Sending it is withheld in this release. */
function Outcome({ base, results, resultsError, settlement, settlementError }: { base: string; results: ResultsView | null; resultsError: string; settlement: SettlementView | null; settlementError: string }) {
  return (
    <div data-testid="service-outcome">
      <h3>Result</h3>
      {resultsError ? <p className="note err" role="alert">Results unavailable: {resultsError}</p>
        : !results ? <p className="note">Reading the result…</p>
        : results.status !== "complete" ? <p className="note" data-testid="result-pending">Pending: {results.provenance?.status === "pending" ? `judge identity at acceptance is not proven (${results.provenance.missing ?? "no record"}).` : results.reason ?? "judging has not finished."}</p>
        : <>
          <p className="note">Winning wishes, by average score of 50 judges (ties go to the lower wish ID). {results.provenance?.distinctAgents ?? 50} distinct judges verified.</p>
          <ol className="list" data-testid="result-winners">{results.winners.map((w) => <li key={w.id}><strong className="num">#{w.id}</strong> · average <span className="num">{score(w)}</span> of 100</li>)}</ol>
          {results.evidencePath && <p className="note"><a href={base + results.evidencePath} target="_blank" rel="noreferrer" data-testid="result-evidence">Download the evidence package</a> <span className="mono">sha256 {results.packageSha256}</span>. Anyone can recompute the ranking from it.</p>}
        </>}
      <h3>Settlement</h3>
      {settlementError ? <p className="note" data-testid="settlement-pending">Not ready: {settlementError}</p>
        : !settlement ? <p className="note">Checking the signed answer…</p>
        : <>
          <p className="note" data-testid="settlement-ready">The panel’s signed {settlement.outcome} matches the recomputed result, the {settlement.separation.panel} panel seats share none of the {settlement.separation.judges} judges’ seats, and settling was simulated against the contract without a revert.</p>
          <dl className="facts"><dt>Contract</dt><dd className="mono">{settlement.transaction.to}</dd><dt>Call</dt><dd>{settlement.transaction.description}</dd><dt>Value</dt><dd>0 ETH</dd></dl>
        </>}
      <button className="btn btn-primary wide" disabled data-testid="review-settlement">Review settlement in wallet</button>
      <p className="note">Off in this release: no settlement is sent from this site until the owner reviews it and a later release enables it.</p>
    </div>
  );
}

export function JudgingService({ rt, wallet, ready, afterCutoff, hasWishes, settled }: { rt: Runtime; wallet?: WalletClient; ready: boolean; afterCutoff: boolean; hasWishes: boolean; settled: boolean }) {
  const base = rt.manifest.release?.serviceUrl ?? null;
  const [order, setOrder] = useState<OrderView | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false);
  const run = useCallback(async (fn: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError("");
    try { await fn(); } catch (e) { setError(explainError(e)); }
    lock.current = false; setBusy(false);
  }, []);
  const [results, setResults] = useState<ResultsView | null>(null);
  const [settlement, setSettlement] = useState<SettlementView | null>(null);
  const [outcomeErr, setOutcomeErr] = useState({ results: "", settlement: "" });
  const id = order?.id, waiting = order?.status === "submitting" || order?.status === "processing";
  const verdictStage = order?.step === "oracle" && order.status === "admitted";
  /** After the panel job is admitted: read the ranking, then the signed and simulated settlement. Reads only. */
  const loadOutcome = useCallback(async () => {
    if (!base) return;
    const errs = { results: "", settlement: "" };
    try { setResults(await callService<ResultsView>(base, "/v1/results")); } catch (e) { setResults(null); errs.results = explainError(e); }
    try { setSettlement(await callService<SettlementView>(base, "/v1/settlement")); } catch (e) { setSettlement(null); errs.settlement = explainError(e); }
    setOutcomeErr(errs);
  }, [base]);
  useEffect(() => { if (verdictStage) void loadOutcome(); }, [verdictStage, id, loadOutcome]);
  useEffect(() => {
    if (!base || !id || !waiting) return;
    const t = setInterval(() => { callService<OrderView>(base, `/v1/judging-requests/${id}`).then(setOrder).catch(() => {}); }, 10_000);
    return () => clearInterval(t);
  }, [base, id, waiting]);

  if (settled) return null;
  if (!base) return <p className="note" data-testid="service-status">Pending: no judging service is hosted, so judging cannot be requested here and no reports exist. IMD site hosting serves static files only.</p>;

  const request = () => run(async () => setOrder(await callService<OrderView>(base, "/v1/judging-requests", {})));
  const pay = () => run(async () => {
    const account = wallet?.account?.address, fee = order?.fee;
    if (!wallet || !account || !order?.id || !fee) return;
    const path = `/v1/judging-requests/${order.id}`;
    const sign = (typed: unknown) => wallet.request({ method: "eth_signTypedData_v4", params: [account, JSON.stringify(typed)] } as never) as Promise<string>;
    // Re-read the same order first: an earlier answer may have been lost after the service moved it on.
    let now = await callService<OrderView>(base, path);
    setOrder(now);
    try {
      // Continue from wherever this order stopped, e.g. after a declined signature or a dropped response.
      if (now.status === "quoted") { now = await callService<OrderView>(base, `${path}/approve`, { payer: account, fee }); setOrder(now); }
      if (now.status === "approved") { now = await callService<OrderView>(base, `${path}/payment-signature`, { signature: await sign(now.paymentTypedData) }); setOrder(now); }
      if (now.status === "payment_signed") setOrder(await callService<OrderView>(base, `${path}/submit`, { quoteSignature: await sign(now.approvalTypedData) }));
    } catch (e) {
      // An answer that never arrived: show the order as the service now has it, and wait for the payer to continue.
      const fresh = await callService<OrderView>(base, path).catch(() => null);
      if (fresh) setOrder(fresh);
      throw e;
    }
  });
  const check = () => run(async () => { if (verdictStage) await loadOutcome(); else setOrder(await callService<OrderView>(base, "/v1/judging-requests", {})); });

  const fee = order?.fee, payable = !!order && ["quoted", "approved", "payment_signed"].includes(order.status);
  return (
    <div data-testid="service-panel">
      {!order && <button className="btn wide" disabled={!afterCutoff || !hasWishes || busy} onClick={request} data-testid="request-judging">Request judging</button>}
      {!order && <p className="note">{!afterCutoff ? "Anyone can request judging after 2027-01-01 00:00 UTC. The owner still signs the start and the Goal." : !hasWishes ? "There are no paid wishes to judge." : "This asks for the next step and shows its fee. It does not charge you."}</p>}
      {order && <>
        <p className="note" role="status" data-testid="service-status">{order.step ? `${STEP[order.step]}: ` : ""}{STATUS[order.status] ?? order.status}
          {order.progress?.total ? ` ${order.progress.accepted ?? 0} of ${order.progress.total} reports accepted.` : ""}</p>
        {fee && <dl className="facts" data-testid="service-fee">
          <dt>Fee</dt><dd><strong className="num">{fee.display}</strong>, from your wallet, never from the gift pool</dd>
          <dt>Network gas</dt><dd>{fee.networkGas}</dd>
          <dt>Paid to</dt><dd className="mono">{fee.payTo}</dd>
          <dt>Token</dt><dd className="mono">{fee.asset}</dd>
          <dt>Quote ends</dt><dd>{formatUtc(BigInt(fee.expiresAt))}</dd>
          <dt>Result</dt><dd>Not guaranteed. The fee buys the work, not an answer.</dd>
        </dl>}
        {order.jobId && <p className="note">Job <span className="mono">{order.jobId}</span></p>}
        {payable && <button className="btn btn-primary wide" disabled={!ready || busy} onClick={pay} data-testid="approve-fee">{busy ? "Waiting for your wallet…" : `Approve and pay ${fee?.display ?? ""}`}</button>}
        {payable && !ready && <p className="note">Connect a wallet on Ethereum that holds the fee.</p>}
        {order.provenance?.status === "pending" && <p className="note" data-testid="provenance-pending">Judge identity at acceptance is not proven yet: {order.provenance.missing ?? "no record"}</p>}
        {verdictStage && <Outcome base={base} results={results} resultsError={outcomeErr.results} settlement={settlement} settlementError={outcomeErr.settlement} />}
        {!payable && !waiting && <button className="btn wide" disabled={busy} onClick={check} data-testid="check-next">{verdictStage ? "Check the result again" : "Check the next step"}</button>}
        {order.payer && <p className="hint">Paying wallet {short(order.payer)}</p>}
      </>}
      {error && <p className="note err" role="alert">{error}</p>}
    </div>
  );
}
