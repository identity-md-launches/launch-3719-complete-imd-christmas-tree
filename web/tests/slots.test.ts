// Slot file: every ID 0-9999 present, the file binds the model digests, and every contact point
// lies on a Trunk (branch) triangle of the pinned source model.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { NodeIO } from "@gltf-transform/core";

const file = JSON.parse(readFileSync("public/slots/slots-v1.json", "utf8"));
describe("slots-v1.json", () => {
  it("has 10,000 finite records and retains its original model metadata", () => {
    expect(file.count).toBe(10000);
    expect(file.slots).toHaveLength(10000);
    for (const r of file.slots) { expect(r).toHaveLength(9); for (const n of r) expect(Number.isFinite(n)).toBe(true); }
    expect(file.model.sourceSha256).toBe(createHash("sha256").update(readFileSync("assets-src/balsam-fir.glb")).digest("hex"));
    // v1 records provenance of the original GLB exports. The WebP export has separate release hashes.
    expect(file.model.lods.map((lod: { path: string }) => lod.path)).toEqual([
      "models/balsam-fir-lod0.glb", "models/balsam-fir-lod1.glb",
    ]);
  });
  it("hangs each ornament below its own contact point and no two share a position", () => {
    const seen = new Set<string>();
    for (const r of file.slots) { expect(r[0]).toBe(r[3]); expect(r[1]).toBeGreaterThan(r[4]); const k = `${r[3]},${r[4]},${r[5]}`; expect(seen.has(k)).toBe(false); seen.add(k); }
  });
  it("every contact point touches a branch triangle (within 2 mm)", async () => {
    const doc = await new NodeIO().read("assets-src/balsam-fir.glb");
    const prim = doc.getRoot().listMeshes().find((m) => m.getName() === "Trunk")!.listPrimitives()[0];
    const P = prim.getAttribute("POSITION")!.getArray()!, I = prim.getIndices()!.getArray()!;
    const C = 0.25, grid = new Map<string, number[]>();
    for (let t = 0; t < I.length; t += 3) {
      const xs = [0, 1, 2].map((k) => P[I[t + k] * 3]), ys = [0, 1, 2].map((k) => P[I[t + k] * 3 + 1]), zs = [0, 1, 2].map((k) => P[I[t + k] * 3 + 2]);
      for (let x = Math.floor(Math.min(...xs) / C); x <= Math.floor(Math.max(...xs) / C); x++)
        for (let y = Math.floor(Math.min(...ys) / C); y <= Math.floor(Math.max(...ys) / C); y++)
          for (let z = Math.floor(Math.min(...zs) / C); z <= Math.floor(Math.max(...zs) / C); z++) { const k = `${x},${y},${z}`; if (!grid.has(k)) grid.set(k, []); grid.get(k)!.push(t); }
    }
    const dist = (p: number[], t: number) => { // distance to triangle plane, inside-or-near test via barycentrics
      const a = [0, 1, 2].map((k) => P[I[t] * 3 + k]), b = [0, 1, 2].map((k) => P[I[t + 1] * 3 + k]), c = [0, 1, 2].map((k) => P[I[t + 2] * 3 + k]);
      const u = b.map((v, i) => v - a[i]), v = c.map((x, i) => x - a[i]), w = p.map((x, i) => x - a[i]);
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]; const nl = Math.hypot(...n);
      const d = Math.abs(n[0] * w[0] + n[1] * w[1] + n[2] * w[2]) / nl;
      const dot = (x: number[], y: number[]) => x[0] * y[0] + x[1] * y[1] + x[2] * y[2];
      const uu = dot(u, u), uv = dot(u, v), vv = dot(v, v), wu = dot(w, u), wv = dot(w, v), den = uv * uv - uu * vv;
      const s = (uv * wv - vv * wu) / den, tt = (uv * wu - uu * wv) / den;
      return s >= -0.02 && tt >= -0.02 && s + tt <= 1.02 ? d : Infinity;
    };
    let worst = 0;
    for (const r of file.slots) {
      const k = `${Math.floor(r[0] / C)},${Math.floor(r[1] / C)},${Math.floor(r[2] / C)}`;
      const best = Math.min(...(grid.get(k) ?? []).map((t) => dist([r[0], r[1], r[2]], t)));
      worst = Math.max(worst, best);
    }
    expect(worst).toBeLessThan(0.002);
  }, 60_000);
});
