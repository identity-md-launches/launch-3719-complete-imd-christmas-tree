// The judging-service panel with a canned service (TEST ONLY): fee before approval, two signatures, no double pay.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WalletClient } from "viem";
import type { Runtime } from "../src/config";
import { JudgingService } from "../src/ui/JudgingService";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
const fee = { amount: "500000000000000000", display: "0.5 IMD", asset: "0xd34a99bc0f67ae1bbd63c660e6d0b0dd03e263b7", payTo: "0x4e0fa57bde726079356537e2f34d671e9f41adbc", network: "eip155:1", expiresAt: 1798765000, quoteHash: "ab", networkGas: "TEST gas note" };
const rt = (serviceUrl: string | null) => ({ manifest: { release: { serviceUrl } } }) as unknown as Runtime;
const payer = "0x1111111111111111111111111111111111111111";
let root: Root, host: HTMLElement, calls: { path: string; method: string; body: unknown }[], answers: Record<string, unknown>, current: object;
const view = (o: object) => ({ id: "r1", step: "goal", fee, payer, ...o });
const click = async (id: string) => { await act(async () => { (host.querySelector(`[data-testid=${id}]`) as HTMLButtonElement).click(); await new Promise((r) => setTimeout(r, 20)); }); };
const render = (url: string | null, wallet?: WalletClient, after = true) => act(async () => { root.render(<JudgingService rt={rt(url)} wallet={wallet} ready={!!wallet} afterCutoff={after} hasWishes settled={false} />); });

beforeEach(() => {
  host = document.createElement("div"); root = createRoot(host); calls = [];
  answers = {
    "/v1/judging-requests": view({ status: "quoted" }),
    "/v1/judging-requests/r1/approve": view({ status: "approved", paymentTypedData: { primaryType: "PAY" } }),
    "/v1/judging-requests/r1/payment-signature": view({ status: "payment_signed", approvalTypedData: { primaryType: "APPROVE" } }),
    "/v1/judging-requests/r1/submit": view({ status: "submitting" }),
  };
  // The order as the service holds it; a GET of the order returns it, every POST moves it on.
  current = view({ status: "quoted" });
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const path = url.replace("https://judging.test.invalid", "");
    calls.push({ path, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : null });
    if (path === "/v1/judging-requests/r1" && !init?.method) return new Response(JSON.stringify(current), { status: 200 });
    const answer = answers[path];
    if (typeof answer === "function") return (answer as () => Response)();
    if (path.startsWith("/v1/judging-requests")) current = answer as object;
    return new Response(JSON.stringify(answer), { status: answer ? 200 : 404 });
  });
});
afterEach(() => { act(() => root.unmount()); vi.unstubAllGlobals(); });

describe("judging service panel", () => {
  it("says pending and offers nothing when no service is hosted", async () => {
    await render(null);
    expect(host.textContent).toMatch(/Pending: no judging service is hosted/);
    expect(host.querySelector("button")).toBeNull(); expect(calls).toHaveLength(0);
  });
  it("keeps requests closed before the cutoff", async () => {
    await render("https://judging.test.invalid", undefined, false);
    expect((host.querySelector("[data-testid=request-judging]") as HTMLButtonElement).disabled).toBe(true);
  });
  it("shows the whole fee before approval, then signs payment and approval once", async () => {
    const signed: string[] = [];
    const wallet = { account: { address: payer }, request: async ({ params }: { params: string[] }) => { signed.push(JSON.parse(params[1]).primaryType); return "0xsig" + signed.length; } } as unknown as WalletClient;
    await render("https://judging.test.invalid", wallet);
    await click("request-judging");
    const shown = host.querySelector("[data-testid=service-fee]")!.textContent!;
    for (const part of ["0.5 IMD", fee.payTo, fee.asset, "TEST gas note", "Not guaranteed"]) expect(shown).toContain(part);
    expect(signed).toEqual([]);
    await click("approve-fee");
    expect(signed).toEqual(["PAY", "APPROVE"]);
    expect(calls.map((c) => c.path.split("/").pop())).toEqual(["judging-requests", "r1", "approve", "payment-signature", "submit"]);
    expect(calls[2].body).toEqual({ payer, fee });
    // outcome unknown: no pay button is left to press
    expect(host.textContent).toMatch(/do not pay again/); expect(host.querySelector("[data-testid=approve-fee]")).toBeNull();
  });
  it("continues after a declined signature without a new approval", async () => {
    let n = 0;
    const wallet = { account: { address: payer }, request: async () => { if (n++ === 0) throw Object.assign(new Error("User rejected"), { code: 4001 }); return "0xsig"; } } as unknown as WalletClient;
    await render("https://judging.test.invalid", wallet);
    await click("request-judging"); await click("approve-fee");
    expect(host.querySelector("[role=alert]")).not.toBeNull();
    await click("approve-fee");
    expect(calls.filter((c) => c.path.endsWith("/approve"))).toHaveLength(1);
    expect(calls.at(-1)!.path).toMatch(/submit$/);
  });
  it("re-reads the same order after a lost approval answer and continues it with no second approval", async () => {
    const signed: string[] = [];
    const wallet = { account: { address: payer }, request: async ({ params }: { params: string[] }) => { signed.push(JSON.parse(params[1]).primaryType); return "0xsig"; } } as unknown as WalletClient;
    const approved = view({ status: "approved", paymentTypedData: { primaryType: "PAY" } });
    // the service saves "approved", then the answer is lost on the way back
    answers["/v1/judging-requests/r1/approve"] = () => { current = approved; throw new TypeError("Failed to fetch"); };
    await render("https://judging.test.invalid", wallet);
    await click("request-judging"); await click("approve-fee");
    expect(host.querySelector("[role=alert]")).not.toBeNull();
    expect(signed).toEqual([]);
    expect(host.textContent).toMatch(/Sign the payment in your wallet/); // the reconciled state, not the stale quote
    await click("approve-fee");
    expect(calls.filter((c) => c.path.endsWith("/approve"))).toHaveLength(1);
    expect(signed).toEqual(["PAY", "APPROVE"]);
    expect(calls.at(-1)!.path).toMatch(/submit$/);
  });
  it("after the panel job is admitted, reads the result and settlement and offers wallet review, switched off", async () => {
    const signed: string[] = [];
    const wallet = { account: { address: payer }, request: async () => { signed.push("x"); return "0x"; } } as unknown as WalletClient;
    answers["/v1/judging-requests"] = view({ step: "oracle", status: "admitted", fee: null, jobId: "j2", oracleRequestId: "o1" });
    answers["/v1/results"] = { status: "complete", reason: null, provenance: { status: "verified", distinctAgents: 50 }, packageSha256: "ef".repeat(32), evidencePath: `/v1/evidence/${"ef".repeat(32)}.json`,
      winners: [{ id: 3, numerator: 4100, denominator: 50 }, { id: 1, numerator: 3900, denominator: 50 }], ranking: [] };
    answers["/v1/settlement"] = { outcome: "verdict", separation: { judges: 50, panel: 75, shared: 0 }, packageSha256: "ef".repeat(32),
      transaction: { chainId: 1, to: "0xfe324945bf6dd21f293cfadeabf2515a76874055", value: "0x0", data: "0x1234", description: "settle(attestation, signature). TEST" } };
    await render("https://judging.test.invalid", wallet);
    await click("request-judging");
    expect(calls.filter((c) => c.path === "/v1/results" && c.method === "GET")).toHaveLength(1);
    expect(calls.filter((c) => c.path === "/v1/settlement" && c.method === "GET")).toHaveLength(1);
    expect(host.querySelector("[data-testid=result-winners]")!.textContent).toMatch(/#3.*82\.00.*#1.*78\.00/);
    expect((host.querySelector("[data-testid=result-evidence]") as HTMLAnchorElement).href).toBe(`https://judging.test.invalid/v1/evidence/${"ef".repeat(32)}.json`);
    expect(host.querySelector("[data-testid=settlement-ready]")).not.toBeNull();
    const review = host.querySelector("[data-testid=review-settlement]") as HTMLButtonElement;
    expect(review.disabled).toBe(true);
    await click("check-next");
    expect(calls.filter((c) => c.path === "/v1/judging-requests")).toHaveLength(1);
    expect(calls.filter((c) => c.path === "/v1/results")).toHaveLength(2);
    expect(signed).toEqual([]);
  });
  it("shows a pending result while judge provenance is unproven, and settlement as not ready", async () => {
    answers["/v1/judging-requests"] = view({ step: "oracle", status: "admitted", fee: null });
    answers["/v1/results"] = { status: "pending", reason: null, provenance: { status: "pending", missing: "No documented route" }, packageSha256: null, evidencePath: null, winners: [], ranking: [] };
    answers["/v1/settlement"] = () => new Response(JSON.stringify({ error: "verdict_pending", message: "Judging has not finished" }), { status: 409 });
    await render("https://judging.test.invalid");
    await click("request-judging");
    expect(host.querySelector("[data-testid=result-pending]")!.textContent).toMatch(/judge identity at acceptance is not proven/);
    expect(host.querySelector("[data-testid=settlement-pending]")!.textContent).toMatch(/Judging has not finished/);
    expect((host.querySelector("[data-testid=review-settlement]") as HTMLButtonElement).disabled).toBe(true);
  });
});
