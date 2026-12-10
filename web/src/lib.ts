// Pure helpers shared by the UI and the tests.
import { formatEther, type Address } from "viem";

export const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
export const utf8Bytes = (s: string) => new TextEncoder().encode(s).length;
export const ZERO = "0x0000000000000000000000000000000000000000" as Address;
export const ZERO32 = `0x${"0".repeat(64)}` as const;

export const colorToHex = (c: number) => `#${(c & 0xffffff).toString(16).padStart(6, "0")}`;
export const hexToColor = (h: string) => parseInt(h.replace("#", ""), 16) & 0xffffff;

export function formatEth(wei: bigint, digits = 6) {
  const s = formatEther(wei);
  const [i, f = ""] = s.split(".");
  const t = f.slice(0, digits).replace(/0+$/, "");
  return `${Number(i).toLocaleString("en-US")}${t ? `.${t}` : ""} ETH`;
}

export function formatUtc(ts: bigint) {
  if (ts === 0n) return "Not set";
  return new Date(Number(ts) * 1000).toISOString().replace("T", " ").replace(/\.\d+Z$/, " UTC");
}

export function formatDuration(sec: bigint) {
  if (sec === 0n) return "Not set";
  const days = sec / 86400n;
  const hours = sec % 86400n / 3600n;
  const minutes = sec % 3600n / 60n;
  const seconds = sec % 60n;
  return [days && `${days} d`, hours && `${hours} h`, minutes && `${minutes} min`, seconds && `${seconds} s`].filter(Boolean).join(" ");
}

export async function sha256Hex(bytes: ArrayBuffer | Uint8Array) {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const d = await crypto.subtle.digest("SHA-256", view as BufferSource);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Contract custom errors, worded as what to do next. */
export const ERROR_TEXT: Record<string, string> = {
  Unauthorized: "This wallet is not allowed to do that. Only the contract owner can start or bind judging.",
  InvalidAddress: "Enter a nonzero address.",
  Frozen: "Terms froze when sales opened and cannot change.",
  InvalidConfiguration: "A judging term is missing or out of range.",
  NotOpen: "Sales are not open. They need verified judging terms and the owner's openSales(), and they close at 2027-01-01 00:00 UTC.",
  InvalidSlot: "Pick a slot from 0 to 9999.",
  SlotTaken: "Someone else took this slot first. Pick another slot.",
  InvalidKind: "Pick an ornament type.",
  WrongPrice: "The amount sent does not match the price.",
  WishTooLong: "Shorten the wish to 280 bytes or less.",
  EmptyWish: "Write a wish first. Every purchase needs one.",
  SettlementUnavailable: "That judging step is not available now.",
  InvalidAttestation: "The signed verdict does not match this attempt.",
  InvalidWishId: "One of the wish IDs does not exist.",
  DuplicateWish: "Each winning wish ID must be different.",
  NothingToClaim: "There is nothing to claim for this wallet.",
  TransferFailed: "Your wallet refused the ETH. Your balance is kept; try again.",
  Reentrant: "Another payment is in progress. Try again.",
};

/** A Goal UUID (8-4-4-4-12 hex) as the contract's bytes16, in byte order; null when malformed or nil. */
export function uuidToBytes16(s: string): `0x${string}` | null {
  const t = s.trim().toLowerCase();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(t)) return null;
  const hex = t.replace(/-/g, "");
  return /^0+$/.test(hex) ? null : `0x${hex}`;
}

/** Turn a viem / wallet error into one plain sentence. */
export function explainError(e: unknown): string {
  const any = e as { name?: string; shortMessage?: string; message?: string; code?: number; cause?: unknown; walk?: (f: (x: unknown) => boolean) => unknown };
  const chain: unknown[] = [];
  let cur: unknown = e;
  while (cur && chain.length < 8) { chain.push(cur); cur = (cur as { cause?: unknown }).cause; }
  for (const c of chain) {
    const x = c as { name?: string; code?: number; data?: { errorName?: string }; errorName?: string };
    if (x.name === "UserRejectedRequestError" || x.code === 4001) return "You rejected the request in your wallet.";
    const name = x.data?.errorName ?? x.errorName;
    if (name && ERROR_TEXT[name]) return ERROR_TEXT[name];
    if (x.name === "InsufficientFundsError") return "This wallet does not have enough ETH for the price and gas.";
  }
  return any.shortMessage ?? any.message ?? String(e);
}

export function validAddress(s: string): s is Address {
  return /^0x[0-9a-fA-F]{40}$/.test(s);
}
