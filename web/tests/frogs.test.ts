// Frog activity regressions measured on the real FrogTroupe (no browser needed): far-LOD newspapers,
// the gift lift staying above the paving, and planted, grounded support feet for both walking activities.
import { beforeAll, describe, expect, it } from "vitest";
import * as THREE from "three";

// jsdom has no 2D canvas: the newspaper texture only needs drawing calls to exist.
beforeAll(() => {
  // every call returns another stub, so gradients and image data work too
  const stub: unknown = new Proxy(function () {}, { get: (_t, k) => (k === "then" ? undefined : stub), apply: () => stub, set: () => true });
  const ctx = stub;
  (HTMLCanvasElement.prototype as unknown as { getContext: () => unknown }).getContext = () => ctx;
});

const PLAZA_Y = 0.01; // courtyard.ts: plaza.position.y
// the same two spots as buildCourtyard().giftSpots
const giftSpots = () => [new THREE.Vector3(Math.sin(-0.62) * 4.3, 0, Math.cos(-0.62) * 4.3), new THREE.Vector3(Math.sin(2.55) * 4.4, 0, Math.cos(2.55) * 4.4)];

async function troupe() {
  const { FrogTroupe } = await import("../src/scene/frogs");
  const t = new FrogTroupe(giftSpots());
  const cam = new THREE.PerspectiveCamera(50, 1, 0.1, 200);
  return { t, cam };
}
const placeCam = (cam: THREE.PerspectiveCamera, lod: THREE.Object3D, dist: number) => {
  lod.updateMatrixWorld(true);
  const o = new THREE.Vector3().setFromMatrixPosition(lod.matrixWorld);
  cam.position.set(o.x + dist, o.y, o.z); cam.updateMatrixWorld(true);
};
const countPages = (root: THREE.Object3D) => { let n = 0; root.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh && m.geometry.type === "PlaneGeometry") n++; }); return n; };
const footMeshes = (rig: { legL: THREE.Group; legR: THREE.Group }) => [rig.legL, rig.legR].map((l) => l.children[l.children.length - 1] as THREE.Mesh);

describe("frog activities", () => {
  it("both readers keep an open newspaper at the near and far LOD", async () => {
    const { t, cam } = await troupe();
    const readers = t.frogs.filter((f) => f.activity === "read");
    expect(readers.length).toBe(2);
    for (const f of readers) {
      for (const d of [13, 15]) {
        t.update(2.5, cam, true); placeCam(cam, f.lod, d); t.update(2.5, cam, true);
        const level = f.lod.getCurrentLevel();
        expect(level).toBe(d < 14 ? 0 : 1);
        expect(countPages(level === 0 ? f.rig.root : f.far.root)).toBe(2);
      }
      // the page turn reaches the far paper too
      expect(f.far.prop!.rotation.equals(f.rig.prop!.rotation)).toBe(true);
    }
  });

  it("the arranged gift never dips below the paving, and moves continuously", async () => {
    const { t, cam } = await troupe();
    cam.position.set(0, 2, 8);
    for (const f of t.frogs.filter((x) => x.activity === "gifts")) {
      let prev: THREE.Vector3 | null = null, worst = Infinity, jump = 0;
      for (let s = 0; s <= 32; s += 0.002) {
        t.update(s, cam);
        f.rig.prop!.updateMatrixWorld(true);
        const b = new THREE.Box3().setFromObject(f.rig.prop!);
        worst = Math.min(worst, b.min.y);
        const c = b.getCenter(new THREE.Vector3());
        if (prev) jump = Math.max(jump, c.distanceTo(prev));
        prev = c;
      }
      expect(worst).toBeGreaterThanOrEqual(PLAZA_Y - 1e-6);
      // 2 ms steps: a carried gift moves well under 1 cm per step; a snap would be decimetres
      expect(jump).toBeLessThan(0.01);
    }
  });

  for (const act of ["walk", "lantern"] as const) it(`${act}: the support sole rests on the paving and stays planted`, async () => {
    const { t, cam } = await troupe();
    for (const f of t.frogs.filter((x) => x.activity === act)) {
      let worstLow = 0, worstSlide = 0, steps = 0;
      let prev: { y: number; p: THREE.Vector3[]; yaw: number; support: number } | null = null;
      for (let s = 0.05; s < 25; s += 0.01) {
        placeCam(cam, f.lod, 3); t.update(s, cam);
        const boxes = footMeshes(f.rig).map((m) => new THREE.Box3().setFromObject(m, true));
        const low = Math.min(boxes[0].min.y, boxes[1].min.y);
        expect(low).toBeGreaterThanOrEqual(PLAZA_Y - 1e-4);
        worstLow = Math.max(worstLow, low - PLAZA_Y);
        const p = boxes.map((b) => b.getCenter(new THREE.Vector3()));
        const support = boxes[0].min.y <= boxes[1].min.y ? 0 : 1;
        // planted: the foot that is down now and was down last sample barely moves horizontally
        // (lantern carriers turn round in place at each end of their path: a pivot, not a stance, so skipped)
        const yaw = f.lod.rotation.y;
        // (a touchdown is not a slide: only the same foot bearing weight in both samples is compared)
        if (prev && prev.support === support && Math.abs(prev.y - low) < 0.01 && Math.abs(yaw - prev.yaw) < 0.005) {
          const was = prev.p[support], now = p[support];
          const dx = Math.hypot(now.x - was.x, now.z - was.z);
          worstSlide = Math.max(worstSlide, dx); steps++;
        }
        prev = { y: low, p, yaw, support };
      }
      expect(worstLow).toBeLessThan(0.006);
      expect(steps).toBeGreaterThan(100);
      // a 10 ms step at walking speed moves the body ~1 cm; a planted foot moves a fraction of that
      expect(worstSlide).toBeLessThan(0.004);
    }
  });
});
