// @vitest-environment node
// Build-time release checks: emit-manifest refuses a readiness record that could open purchases without
// every required gate, its evidence and a hosted HTTPS service.
import { describe, expect, it } from "vitest";
import readiness from "../deployment/readiness.json";
import { REQUIRED_GATES } from "../src/release";
// @ts-ignore plain ESM build script without types
import { buildManifest, checkRelease, REQUIRED_GATES as BUILD_GATES } from "../scripts/deployment.mjs";

const verified = (id: string) => ({ id, label: id, status: "verified", evidence: "TEST evidence", missing: null });
const rec = (o: object = {}) => ({ schema: "imd-tree-readiness-v1", releasedAt: "", checkedAt: "", block: null, ready: true, salesAuthorized: true,
  serviceUrl: "https://judging.test.example", gates: REQUIRED_GATES.map(verified), ...o });

describe("build-time release record", () => {
  it("uses the same required gates as the browser", () => expect(BUILD_GATES).toEqual([...REQUIRED_GATES]));
  it("rejects the checked-in record cut down to its contract gate, even claiming ready", () => {
    const contractOnly = { ...readiness, ready: true, salesAuthorized: true, serviceUrl: null, gates: readiness.gates.filter((g) => g.id === "contract") };
    expect(() => buildManifest([], contractOnly)).toThrow(/missing/);
  });
  it("rejects omissions, repeats, unknown gates, unevidenced gates and a missing or plain-HTTP service", () => {
    for (const bad of [rec({ gates: REQUIRED_GATES.slice(1).map(verified) }), rec({ gates: [...REQUIRED_GATES.map(verified), verified("contract")] }),
      rec({ gates: [...REQUIRED_GATES.map(verified), verified("extra")] }), rec({ gates: REQUIRED_GATES.map((id) => ({ ...verified(id), evidence: "" })) }),
      rec({ serviceUrl: null }), rec({ serviceUrl: "http://judging.test.example" }), rec({ ready: false })]) expect(() => checkRelease(bad)).toThrow();
    expect(() => buildManifest([], rec())).not.toThrow();
  });
  it("builds the checked-in record, closed", () => {
    const m = buildManifest([]);
    expect(m.release.ready).toBe(false); expect(m.release.salesAuthorized).toBe(false); expect(m.release.serviceUrl).toBeNull();
  });
});
