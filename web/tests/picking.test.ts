// Screen-space selection: touch radius, ambiguity, and stem occlusion (pure functions, no WebGL).
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { hiddenByTrunk, pickScreen, trunkRadius } from "../src/scene/slots";

const file = JSON.parse(readFileSync("public/slots/slots-v1.json", "utf8"));
const slots: number[][] = file.slots;
// orthographic-style projection looking down -z from z = 30: x right, y up, 40 px per model unit
const eyeFront: [number, number, number] = [0, 5, 30];
const project = (r: readonly number[]) => ({ x: 500 + r[3] * 40, y: 500 - (r[4] - 5) * 40, depth: (30 - r[5]) / 60 });

describe("screen-space picking", () => {
  it("keeps all 10,000 slot coordinates", () => {
    expect(file.count).toBe(10000);
    expect(slots).toHaveLength(10000);
    expect(slots.every((r) => r.length === 9 && r.every(Number.isFinite))).toBe(true);
  });
  it("selects one clear slot within the touch radius", () => {
    const fake = [[0, 0, 0, 0, 5, 1, 0, 0, 0], [0, 0, 0, 1, 5, 1, 0, 0, 0]];
    const pick = pickScreen({ x: 505, y: 500 }, [0, 1], fake, project, eyeFront, 22);
    expect(pick).toEqual({ slot: 0, choices: [] });
  });
  it("misses outside the radius and returns nothing", () => {
    const fake = [[0, 0, 0, 0, 5, 1, 0, 0, 0]];
    expect(pickScreen({ x: 560, y: 500 }, [0], fake, project, eyeFront, 22)).toEqual({ slot: null, choices: [] });
  });
  it("offers choices when two slots are about equally near", () => {
    const fake = [[0, 0, 0, 0, 5, 1, 0, 0, 0], [0, 0, 0, 0.05, 5, 1, 0, 0, 0], [0, 0, 0, 0.1, 5.05, 1, 0, 0, 0]];
    const pick = pickScreen({ x: 501, y: 500 }, [0, 1, 2], fake, project, eyeFront, 22);
    expect(pick.slot).toBeNull();
    expect(pick.choices.slice(0, 2).sort()).toEqual([0, 1]);
  });
  it("rejects a slot the stem hides and keeps one on the near side", () => {
    const behind = [0, 0, 0, 0, 5, -0.5, 0, 0, 0], front = [0, 0, 0, 0, 5, 0.5, 0, 0, 0];
    expect(hiddenByTrunk(eyeFront, behind)).toBe(true);
    expect(hiddenByTrunk(eyeFront, front)).toBe(false);
    const pick = pickScreen({ x: 500, y: 500 }, [0, 1], [behind, front], project, eyeFront, 22);
    expect(pick).toEqual({ slot: 1, choices: [] });
    expect(pickScreen({ x: 500, y: 500 }, [0], [behind], project, eyeFront, 22)).toEqual({ slot: null, choices: [] });
  });
  it("never hides a real slot from a camera on its own side", () => {
    let hidden = 0;
    for (const r of slots) {
      const len = Math.hypot(r[3], r[5]) || 1, eye: [number, number, number] = [(r[3] / len) * 25, r[4], (r[5] / len) * 25];
      if (hiddenByTrunk(eye, r)) hidden++;
    }
    expect(hidden).toBe(0);
  });
  it("stem tapers from base to crown", () => {
    expect(trunkRadius(0)).toBeCloseTo(0.14);
    expect(trunkRadius(10)).toBeLessThan(0.04);
    expect(trunkRadius(12)).toBe(0);
  });
});
