// What this site lets a wallet send, and why purchases are closed.
//
// Buying needs all three: the contract says salesOpen(), every readiness gate in this release's record is
// verified, and the owner has authorised sales for this release. The record is `release` in
// imd-deployment.json, written at build time from deployment/readiness.json (made by service/).
// Readiness alone never opens purchases.
import type { TreeState } from "./chain";
import REQUIRED from "./required-gates.json";

/** Every gate a release record must carry, once each. The service's readiness command emits exactly these. */
export const REQUIRED_GATES: readonly string[] = REQUIRED;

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

const httpsUrl = (u: unknown) => {
  if (typeof u !== "string") return false;
  try { const x = new URL(u); return x.protocol === "https:" && !x.username && !x.password && x.hostname.includes("."); } catch { return false; }
};

/** Why a record cannot open purchases, whatever its `ready` flag says. Empty only for a complete, verified record. */
export function releaseProblems(r?: ReleaseRecord): string[] {
  if (!r) return ["no readiness record"];
  const out: string[] = [], ids = (Array.isArray(r.gates) ? r.gates : []).map((g) => g?.id);
  for (const id of REQUIRED_GATES) if (!ids.includes(id)) out.push(`gate ${id} is missing`);
  for (const id of new Set(ids)) if (ids.filter((x) => x === id).length > 1) out.push(`gate ${id} appears twice`);
  for (const id of ids) if (!REQUIRED_GATES.includes(id)) out.push(`gate ${id} is not a known gate`);
  for (const g of r.gates ?? []) if (g?.status !== "verified" || typeof g.evidence !== "string" || !g.evidence.trim()) out.push(`gate ${g?.id} is not verified with evidence`);
  if (!httpsUrl(r.serviceUrl)) out.push("no HTTPS judging service URL");
  return out;
}

export function purchasesAllowed(r?: ReleaseRecord): boolean {
  return !!r && r.ready === true && r.salesAuthorized === true && releaseProblems(r).length === 0;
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
    const known = (release?.gates ?? []).filter((g) => REQUIRED_GATES.includes(g.id) && g.status === "verified" && !!g.evidence).length;
    const why = !release ? "this release has no readiness record"
      : left > 0 || known < REQUIRED_GATES.length ? `${REQUIRED_GATES.length - known} of ${REQUIRED_GATES.length} judging readiness checks are still open`
      : releaseProblems(release).length ? "this release names no hosted judging service"
      : "the owner has not authorised sales for this release";
    return t.salesOpen ? `Purchases are off on this site: ${why}.` : `Sales are closed: ${why}.`;
  }
  return t.salesOpen ? null : "Sales are closed: the owner has not opened them in the contract.";
}
