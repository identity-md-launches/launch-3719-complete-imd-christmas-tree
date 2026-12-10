// The visitor's unsent ornament draft: kind, colour, wish, chosen slot and referrer. Kept in React
// state at the app root (so tabs and the sheet never reset it) and mirrored to sessionStorage (so a
// reload, or opening the guide and coming back, keeps it too).
import { getAddress, isAddress } from "viem";
import { CANONICAL_URL } from "../config";

export interface Draft { kind: number; color: string; wish: string; slot: number | null; ref: string }
export const DRAFT_KEY = "imd-tree-draft-v1";
export const DEFAULT_DRAFT: Draft = { kind: 1, color: "#c8102e", wish: "", slot: null, ref: "" };

/** A referrer from the page URL (?ref=0x…), checksummed; "" when absent; null when present but malformed. */
export function refFromUrl(search = location.search): string | null {
  const raw = new URLSearchParams(search).get("ref");
  if (raw == null || raw.trim() === "") return "";
  const v = raw.trim();
  return isAddress(v, { strict: false }) ? getAddress(v) : null;
}

export function loadDraft(storage: Pick<Storage, "getItem"> = sessionStorage, search = location.search): { draft: Draft; badRef: string | null } {
  let draft = { ...DEFAULT_DRAFT };
  try {
    const raw = storage.getItem(DRAFT_KEY);
    if (raw) {
      const d = JSON.parse(raw) as Partial<Draft>;
      draft = {
        kind: Number.isInteger(d.kind) && d.kind! >= 1 && d.kind! <= 7 ? d.kind! : 1,
        color: typeof d.color === "string" && /^#[0-9a-f]{6}$/i.test(d.color) ? d.color : DEFAULT_DRAFT.color,
        wish: typeof d.wish === "string" ? d.wish.slice(0, 600) : "",
        slot: Number.isInteger(d.slot) && d.slot! >= 0 && d.slot! < 10000 ? d.slot! : null,
        ref: typeof d.ref === "string" && isAddress(d.ref, { strict: false }) ? getAddress(d.ref) : "",
      };
    }
  } catch { /* a corrupt draft is dropped */ }
  // a link's ?ref= wins over a stored one: the visitor just followed it
  const url = refFromUrl(search);
  const params = new URLSearchParams(search);
  if (url) draft.ref = url;
  return { draft, badRef: url === null ? params.get("ref") : null };
}

export function saveDraft(d: Draft, storage: Pick<Storage, "setItem"> = sessionStorage) {
  try { storage.setItem(DRAFT_KEY, JSON.stringify(d)); } catch { /* private mode: state still lives in memory */ }
}

/** Keep the address bar's ?ref= in step with the draft, without a reload or a history entry. */
export function syncRefInUrl(ref: string) {
  const u = new URL(location.href);
  if (ref) u.searchParams.set("ref", ref); else u.searchParams.delete("ref");
  if (u.href !== location.href) history.replaceState(history.state, "", u.href);
}

/** The visitor's own referral link: the published site with ?ref=<wallet>. */
export function referralLink(address: string, base = CANONICAL_URL) {
  const u = new URL(base);
  u.searchParams.set("ref", getAddress(address));
  return u.href;
}
