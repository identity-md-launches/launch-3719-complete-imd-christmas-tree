// The slim gift strip: the confirmed onchain gift pool (giftPool(), never the contract balance or
// claimable credit), ornaments of 10,000, paid wishes and the round status. A failed read is shown
// as failed, never as zero; an old read is marked stale with its block.
import type { TreeState } from "../chain";
import { formatEth } from "../lib";

export interface StripState { tree: TreeState | null; error: string | null; lastOk: number | null; fixture: boolean; /** purchases allowed by this release */ allowed?: boolean }
export const STALE_MS = 75_000;

export type Round = { label: string; tone: "closed" | "open" | "judging" | "settled" };

/** Round status from confirmed state; pure, so the tests cover every branch. */
export function roundStatus(t: Pick<TreeState, "salesOpened" | "salesOpen" | "deadline" | "blockTime" | "settled" | "wishCount">, allowed = false): Round {
  if (t.settled) return { label: "Settled: winners can claim", tone: "settled" };
  if (t.blockTime >= t.deadline) return { label: t.wishCount === 0n ? "Sales ended: no wishes" : "Sales ended: judging pending", tone: "judging" };
  if (t.salesOpen) return allowed ? { label: "Sales open", tone: "open" } : { label: "Purchases off on this site", tone: "closed" };
  return { label: allowed ? "Sales not opened yet" : "Sales closed: judging pending", tone: "closed" };
}

/** What the pool figure is called: the gift pool now, never "lifetime gifts". */
export function poolLabel(t: Pick<TreeState, "settled">) {
  return t.settled ? "Left in gift pool" : "Gift pool";
}

export function stripView(s: StripState, now = Date.now()) {
  const t = s.tree;
  if (!t) return { phase: s.error ? "error" as const : "loading" as const };
  const stale = !s.fixture && (s.error != null || (s.lastOk != null && now - s.lastOk > STALE_MS));
  return {
    phase: stale ? "stale" as const : "ok" as const,
    pool: s.fixture ? "Synthetic" : formatEth(t.giftPool, 6).replace(" ETH", ""),
    poolLabel: poolLabel(t),
    ornaments: Number(t.ornamentCount).toLocaleString("en-US"),
    wishes: t.wishCount.toLocaleString("en-US"),
    round: roundStatus(t, s.allowed),
    block: t.blockNumber,
  };
}

export function GiftStrip({ state, onRetry, chainName }: { state: StripState; onRetry: () => void; chainName: string }) {
  const v = stripView(state);
  if (v.phase === "loading") return <aside className="strip" aria-label="Gift pool" aria-busy="true"><span className="strip-item muted">Reading the gift pool from {chainName}…</span></aside>;
  if (v.phase === "error") return (
    <aside className="strip err" aria-label="Gift pool">
      <span className="strip-item" role="alert">Gift pool unavailable: couldn’t read {chainName}.</span>
      <button className="link strip-retry" onClick={onRetry}>Retry</button>
    </aside>
  );
  if (!("round" in v) || !v.round) return null;
  return (
    <aside className={`strip ${v.phase}`} aria-label="Gift pool">
      <span className="strip-item" data-testid="strip-pool"><span className="strip-k">{v.poolLabel}</span> <strong className="num">{v.pool}</strong>{state.fixture ? "" : <> ETH</>}</span>
      <span className="strip-item" data-testid="strip-ornaments"><strong className="num">{v.ornaments}</strong><span className="strip-k">/10,000 ornaments</span></span>
      <span className="strip-item" data-testid="strip-wishes"><strong className="num">{v.wishes}</strong> <span className="strip-k">paid wishes</span></span>
      <span className={`strip-item round ${v.round.tone}`} data-testid="strip-round">{state.fixture ? "Fixture: writes off" : v.round.label}</span>
      {v.phase === "stale" && <span className="strip-item stale-note" role="status">Stale, block {v.block.toString()} <button className="link strip-retry" onClick={onRetry}>Refresh</button></span>}
    </aside>
  );
}
