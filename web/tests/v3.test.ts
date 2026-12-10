// V3 mainnet behaviour: state mapping, judging phases, winners, unavailable reads, referral split.
import { describe, expect, it } from "vitest";
import { judgingPhase, readTree, winnerRows, type TreeState } from "../src/chain";
import { roundStatus, stripView } from "../src/ui/GiftStrip";
import { refSplit } from "../src/ui/refsplit";
import { canDispatch, closedReason, purchasesAllowed, releaseProblems, REQUIRED_GATES, type ReleaseRecord } from "../src/release";
import { referralLink } from "../src/ui/draft";
import readiness from "../deployment/readiness.json";
import { uuidToBytes16 } from "../src/lib";
import abi from "../public/abi/ImdChristmasTreeV3.json";
import type { Runtime } from "../src/config";

const ZERO = "0x0000000000000000000000000000000000000000";
type P = Parameters<typeof judgingPhase>[0];
const base: P = { salesOpened: false, oracleSigner: ZERO, blockTime: 1_790_000_000n, deadline: 1798761600n, settled: false, activeAttempt: 0n, attempts: [], wishCount: 0n };

describe("judging phase", () => {
  it("is pending while no signer is set", () => expect(judgingPhase({ ...base })).toBe("terms-pending"));
  it("waits for the owner after the cutoff", () => expect(judgingPhase({ ...base, blockTime: 1798761600n, wishCount: 3n })).toBe("awaiting-start"));
  it("has nothing to judge with zero wishes", () => expect(judgingPhase({ ...base, blockTime: 1798761600n })).toBe("no-wishes"));
  it("tracks bind window and expiry", () => {
    const a: P["attempts"][number] = { id: 1, starter: ZERO, startedAt: 1798762000n, boundAt: 0n, goalId: `0x${"0".repeat(32)}`, status: 1 };
    const s: P = { ...base, blockTime: 1798762100n, wishCount: 3n, activeAttempt: 1n, attempts: [a] };
    expect(judgingPhase(s)).toBe("awaiting-bind");
    expect(judgingPhase({ ...s, blockTime: 1798762000n + 3600n })).toBe("bind-expired");
    expect(judgingPhase({ ...s, attempts: [{ ...a, goalId: `0x${"1".repeat(32)}` }] })).toBe("awaiting-verdict");
  });
  it("reports settled", () => expect(judgingPhase({ ...base, settled: true })).toBe("settled"));
});

describe("winners", () => {
  const wishes = [1, 2, 3].map((id) => ({ id, author: id === 3 ? "0xb" : "0xa", slot: id, wish: `w${id}` })) as TreeState["wishes"];
  it("splits equally with dust to the lowest IDs and allows one wallet several wins", () => {
    const rows = winnerRows({ settled: true, winners: [1, 2, 3], wishes }, 10n);
    expect(rows.map((r) => r.share)).toEqual([4n, 3n, 3n]);
    expect(rows.filter((r) => r.author === "0xa")).toHaveLength(2);
  });
  it("shows nothing before settlement and unavailable shares without the event", () => {
    expect(winnerRows({ settled: false, winners: [], wishes }, null)).toEqual([]);
    expect(winnerRows({ settled: true, winners: [1], wishes }, null)[0].share).toBeNull();
  });
});

describe("gift strip", () => {
  it("shows unavailable, not zero, when the first read fails", () => {
    expect(stripView({ tree: null, error: "boom", lastOk: null, fixture: false }).phase).toBe("error");
  });
  it("labels closed sales with pending judging", () => {
    expect(roundStatus({ salesOpened: false, salesOpen: false, deadline: 1798761600n, blockTime: 1n, settled: false, wishCount: 0n }).label).toBe("Sales closed: judging pending");
  });
});

describe("referral split", () => {
  it("quotes 85% without a referrer, 60% with an eligible one, none while unverified", () => {
    expect(refSplit("", null, false).gift).toBe(85);
    const ref = "0x1111111111111111111111111111111111111111";
    expect(refSplit(ref, { status: "eligible", owned: 1, block: 1n }, false).gift).toBe(60);
    expect(refSplit(ref, { status: "no-ornament", block: 1n }, false).gift).toBe(85);
    expect(refSplit(ref, { status: "error", message: "429" }, false).gift).toBeNull();
    expect(refSplit(ref, null, false).gift).toBeNull();
  });
});

describe("release gating", () => {
  it("never dispatches sales activation, terms or settlement", () => {
    for (const f of ["openSales", "setJudgingTerms", "settle", "submitWish", "refund"]) expect(canDispatch(f)).toBe(false);
    for (const f of ["claim", "startAttempt", "bindGoal"]) expect(canDispatch(f)).toBe(true);
    expect(canDispatch("claim", true)).toBe(false);
  });
  const gate = (status: "verified" | "missing", id = "x") => ({ id, label: "x", status, evidence: status === "verified" ? "TEST evidence" : null, missing: null });
  const all = () => REQUIRED_GATES.map((id) => gate("verified", id));
  const rec = (o: Partial<ReleaseRecord>): ReleaseRecord => ({ releasedAt: "", checkedAt: "", block: null, ready: true, salesAuthorized: true, serviceUrl: "https://judging.test.example", gates: all(), ...o });
  const open = { salesOpened: true, salesOpen: true, blockTime: 1n, deadline: 1798761600n };
  it("buys only with every gate verified and the owner's authorisation, whatever the contract says", () => {
    expect(canDispatch("buy")).toBe(false);
    expect(canDispatch("buy", false, rec({ salesAuthorized: false }))).toBe(false);
    expect(canDispatch("buy", false, rec({ ready: false }))).toBe(false);
    expect(canDispatch("buy", false, rec({ gates: [...all().slice(1), gate("missing", "contract")] }))).toBe(false);
    expect(canDispatch("buy", false, rec({ gates: [] }))).toBe(false);
    expect(canDispatch("buy", false, rec({}))).toBe(true);
    expect(closedReason(open, rec({ salesAuthorized: false }))).toMatch(/owner has not authorised/);
    expect(closedReason(open, rec({}))).toBeNull();
    expect(closedReason(null, rec({}))).toMatch(/unavailable/);
  });
  it("refuses a truncated, repeated or service-less record at runtime and at build time", async () => {
    const contractOnly = { ...rec({}), gates: [(readiness as unknown as ReleaseRecord).gates.find((g) => g.id === "contract")!], serviceUrl: null };
    const truncated = [contractOnly, rec({ gates: all().slice(1) }), rec({ gates: [...all(), gate("verified", "contract")] }), rec({ serviceUrl: null }),
      rec({ serviceUrl: "http://judging.test.example" }), rec({ gates: all().map((g) => ({ ...g, evidence: null })) }), rec({ gates: [...all(), gate("verified", "extra")] })];
    for (const r of truncated) {
      expect(canDispatch("buy", false, r)).toBe(false);
      expect(closedReason(open, r)).not.toBeNull();
    }
    expect(releaseProblems(contractOnly)).toContain("no HTTPS judging service URL");
  });
  it("ships closed", () => {
    expect(purchasesAllowed(readiness as unknown as ReleaseRecord)).toBe(false);
    expect(closedReason({ ...open, salesOpen: false, salesOpened: false }, readiness as unknown as ReleaseRecord)).toMatch(/readiness checks are still open/);
  });
  it("uses the published hostname in referral links", () => {
    expect(referralLink("0x1111111111111111111111111111111111111111")).toBe("https://christmastree.imd.site/?ref=0x1111111111111111111111111111111111111111");
  });
  it("converts Goal UUIDs to bytes16 and refuses nil or malformed ones", () => {
    expect(uuidToBytes16("0123abcd-0000-4000-8000-00000000000f")).toBe("0x0123abcd00004000800000000000000f");
    expect(uuidToBytes16("00000000-0000-0000-0000-000000000000")).toBeNull();
    expect(uuidToBytes16("nope")).toBeNull();
  });
});

describe("readTree", () => {
  it("rejects the whole refresh when any read fails, so nothing is shown as zero", async () => {
    const client = {
      getBlockNumber: async () => 100n,
      getBlock: async () => ({ number: 98n, hash: "0xab", timestamp: 1n }),
      readContract: async ({ functionName }: { functionName: string }) => { if (functionName === "giftPool") throw new Error("HTTP 503"); return 0n; },
      getBalance: async () => 0n,
    };
    const rt = { address: ZERO, abi, manifest: { deployBlock: 1 } } as unknown as Runtime;
    await expect(readTree(client as never, rt)).rejects.toThrow("HTTP 503");
  });
});

import { checkReferrer, switchToChain } from "../src/chain";
import { classify } from "../src/referrals";

describe("wrong network", () => {
  const rt = { chain: { id: 1 }, walletAddChain: { chainId: "0x1", chainName: "Ethereum" } } as unknown as Runtime;
  it("switches to chain 1, and adds it first when the wallet does not know it", async () => {
    const calls: string[] = [];
    let first = true;
    await switchToChain({ request: async ({ method }) => { calls.push(method); if (method === "wallet_switchEthereumChain" && first) { first = false; throw Object.assign(new Error("Unrecognized chain"), { code: 4902 }); } return null; } }, rt);
    expect(calls).toEqual(["wallet_switchEthereumChain", "wallet_addEthereumChain", "wallet_switchEthereumChain"]);
  });
  it("surfaces a rejected switch", async () => {
    await expect(switchToChain({ request: async () => { throw Object.assign(new Error("User rejected"), { code: 4001 }); } }, rt)).rejects.toThrow("User rejected");
  });
});

describe("referral RPC failures", () => {
  it("reports an error, never eligibility, when the RPC fails", async () => {
    const client = { getBlockNumber: async () => 1n, readContract: async () => { throw new Error("HTTP 429 Too Many Requests"); } };
    const r = await checkReferrer(client as never, { address: ZERO, abi } as unknown as Runtime, "0x1111111111111111111111111111111111111111");
    expect(r.status).toBe("error");
    expect(refSplit("0x1111111111111111111111111111111111111111", r, false).gift).toBeNull();
  });
  it("classifies provider log-range, pruning and rate refusals", () => {
    expect(classify(new Error("query exceeds max block range 10000")).kind).toBe("range");
    expect(classify(Object.assign(new Error("pruned history unavailable"), { code: 4444 })).kind).toBe("pruned");
    expect(classify(Object.assign(new Error("Too Many Requests"), { status: 429 })).kind).toBe("rate");
  });
});
