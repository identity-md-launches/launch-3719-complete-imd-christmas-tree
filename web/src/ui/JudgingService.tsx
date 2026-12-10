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
  progress?: { accepted?: number; total?: number };
}

const STEP = { goal: "Open the 50-judge Goal", oracle: "Ask the verification panel" } as const;
const STATUS: Record<string, string> = {
  awaiting_owner_start: "Waiting for the owner to start the judging attempt. No fee is due yet.",
  judging: "The judges are working. Nothing to pay now.",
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
  const id = order?.id, waiting = order?.status === "submitting" || order?.status === "processing";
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
    // Continue from wherever this order stopped, e.g. after a declined signature.
    let now = order.status === "quoted" ? await callService<OrderView>(base, `${path}/approve`, { payer: account, fee }) : order;
    setOrder(now);
    if (now.status === "approved") { now = await callService<OrderView>(base, `${path}/payment-signature`, { signature: await sign(now.paymentTypedData) }); setOrder(now); }
    if (now.status === "payment_signed") setOrder(await callService<OrderView>(base, `${path}/submit`, { quoteSignature: await sign(now.approvalTypedData) }));
  });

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
        {!payable && !waiting && <button className="btn wide" disabled={busy} onClick={request}>Check the next step</button>}
        {order.payer && <p className="hint">Paying wallet {short(order.payer)}</p>}
      </>}
      {error && <p className="note err" role="alert">{error}</p>}
    </div>
  );
}
