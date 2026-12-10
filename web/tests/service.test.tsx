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
let root: Root, host: HTMLElement, calls: { path: string; body: unknown }[], answers: Record<string, unknown>;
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
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const path = url.replace("https://judging.test.invalid", "");
    calls.push({ path, body: init?.body ? JSON.parse(String(init.body)) : null });
    return new Response(JSON.stringify(answers[path]), { status: 200 });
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
    expect(calls.map((c) => c.path.split("/").pop())).toEqual(["judging-requests", "approve", "payment-signature", "submit"]);
    expect(calls[1].body).toEqual({ payer, fee });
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
});
