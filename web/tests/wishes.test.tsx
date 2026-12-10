// The Wishes panel after a failed refresh, and its empty-list sentence from live state (DOM, no network).
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TreeState } from "../src/chain";
import type { Runtime } from "../src/config";
import { noWishesText, WishesPanel } from "../src/App";

// The WebGL scene is not needed for this panel and jsdom has no canvas.
vi.mock("../src/scene/TreeScene", () => ({ TreeScene: class {} }));

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
const DEADLINE = 1798761600n;
const tree = (o: Partial<TreeState> = {}) => ({ blockNumber: 26599817n, wishCount: 0n, wishes: [], winners: [], salesOpened: false, salesOpen: false, blockTime: 1796905943n, deadline: DEADLINE, ...o }) as unknown as TreeState;
const rt = { explorer: "https://etherscan.io" } as unknown as Runtime;
let root: Root, host: HTMLElement;
beforeEach(() => { host = document.createElement("div"); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); });
const render = (t: TreeState | null, error: string | null) => act(() => { root.render(<WishesPanel rt={rt} tree={t} error={error} go={() => {}} onRetry={() => {}} />); });

describe("paid wishes panel", () => {
  it("after a successful zero read says sales have not opened", async () => {
    await render(tree(), null);
    expect(host.querySelector("[data-testid=no-wishes]")!.textContent).toBe("No paid wishes yet: sales have not opened.");
    expect(host.querySelector("[data-testid=wishes-unavailable]")).toBeNull();
  });
  it("when the next refresh fails, says unavailable with Retry and shows no current zero", async () => {
    await render(tree(), "HTTP 503");
    expect(host.querySelector("[data-testid=wishes-unavailable]")!.textContent).toMatch(/Paid wishes unavailable\. Retry/);
    expect(host.querySelector("[data-testid=no-wishes]")).toBeNull();
    expect(host.textContent).toMatch(/Snapshot from block 26599817, before the failed read/);
    expect(host.textContent).not.toMatch(/Paid wishes at block/);
  });
  it("says sales ended with no paid wishes once the cutoff has passed", async () => {
    await render(tree({ salesOpened: true, salesOpen: false, blockTime: DEADLINE + 10n }), null);
    expect(host.querySelector("[data-testid=no-wishes]")!.textContent).toBe("Sales ended with no paid wishes.");
  });
  it("words every live state", () => {
    expect(noWishesText({ salesOpened: true, salesOpen: true, blockTime: 1n, deadline: DEADLINE })).toBe("No paid wishes yet.");
    expect(noWishesText({ salesOpened: true, salesOpen: false, blockTime: 1n, deadline: DEADLINE })).toBe("No paid wishes yet: sales are closed.");
    expect(noWishesText({ salesOpened: false, salesOpen: false, blockTime: DEADLINE, deadline: DEADLINE })).toBe("Sales ended with no paid wishes.");
  });
  it("is unavailable with no read at all", async () => {
    await render(null, "HTTP 503");
    expect(host.querySelector("[data-testid=unavailable]")).not.toBeNull();
  });
});
