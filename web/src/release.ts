// What this site lets a wallet send, and why purchases are closed.
//
// Buying needs all three: the contract says salesOpen(), every readiness gate in this release's record is
// verified, and the owner has authorised sales for this release. The record is `release` in
// imd-deployment.json, written at build time from deployment/readiness.json (made by service/).
// Readiness alone never opens purchases.
import type { TreeState } from "./chain";

export interface Gate { id: string; label: string; status: "verified" | "unverified" | "missing"; evidence: string | null; missing: string | null }
export interface ReleaseRecord {
  releasedAt: string;
  checkedAt: string;
  block: { number: number; hash: string } | null;
  ready: boolean;
  salesAuthorized: boolean;
  serviceUrl: string | null;
  gates: Gate[];
}

const enabledActions = new Set(["buy", "claim", "startAttempt", "bindGoal", "voidExpiredAttempt"]);
/** Owner calls the contract has but this site deliberately does not offer. */
export const WITHHELD_ACTIONS = ["setJudgingTerms", "openSales", "settle"] as const;

export const openGates = (r?: ReleaseRecord) => (r?.gates ?? []).filter((g) => g.status !== "verified");

export function purchasesAllowed(r?: ReleaseRecord): boolean {
  return !!r && r.ready === true && r.salesAuthorized === true && r.gates.length > 0 && openGates(r).length === 0;
}

export function canDispatch(functionName: string, fixture = false, release?: ReleaseRecord): boolean {
  return !fixture && enabledActions.has(functionName) && (functionName !== "buy" || purchasesAllowed(release));
}

/** One sentence on why buying is off, from the live contract state and this release's record. Null when it is on. */
export function closedReason(t: Pick<TreeState, "salesOpened" | "salesOpen" | "blockTime" | "deadline"> | null, release?: ReleaseRecord): string | null {
  if (!t) return "Sales status is unavailable until the contract is read.";
  if (t.blockTime >= t.deadline) return "Sales ended at 2027-01-01 00:00 UTC.";
  const left = openGates(release).length;
  if (!purchasesAllowed(release)) {
    const why = !release ? "this release has no readiness record" : left > 0
      ? `${left} of ${release.gates.length} judging readiness checks are still open`
      : "the owner has not authorised sales for this release";
    return t.salesOpen ? `Purchases are off on this site: ${why}.` : `Sales are closed: ${why}. See Judging.`;
  }
  return t.salesOpen ? null : "Sales are closed: the owner has not opened them in the contract.";
}
