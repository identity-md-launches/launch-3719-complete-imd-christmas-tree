// The referral split the contract will apply, from its own eligibility rule. Pure, so tests cover it.
import type { RefCheck } from "../chain";
import { validAddress } from "../lib";

export type RefState = "none" | "invalid" | "fixture" | "checking" | "error" | "eligible" | "ineligible";
/** `gift` is quoted only once eligibility has resolved; an RPC failure quotes nothing rather than guess. */
export function refSplit(ref: string, check: RefCheck | null, fixture = false): { state: RefState; gift: 60 | 85 | null } {
  if (!ref) return { state: "none", gift: 85 };
  if (!validAddress(ref)) return { state: "invalid", gift: null };
  if (fixture) return { state: "fixture", gift: null };
  if (!check) return { state: "checking", gift: null };
  if (check.status === "error") return { state: "error", gift: null };
  return check.status === "eligible" ? { state: "eligible", gift: 60 } : { state: "ineligible", gift: 85 };
}
