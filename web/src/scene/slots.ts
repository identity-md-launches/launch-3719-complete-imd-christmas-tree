import { sha256Hex } from "../lib";

export interface SlotFile {
  format: "imd-christmas-tree-slots";
  version: number;
  count: number;
  model: { sourceSha256: string; lods: { path: string; sha256: string }[] };
  convention: Record<string, string>;
  fields: string[];
  /** [contactX, contactY, contactZ, x, y, z, rotX, rotY, rotZ] per slot ID */
  slots: number[][];
}
export interface LoadedSlots { file: SlotFile; sha256: string }

/** Fetch the slot file and hash its exact bytes; the digest is compared with the contract's slotData. */
export async function loadSlots(url: string, fetcher: typeof fetch = fetch): Promise<LoadedSlots> {
  const res = await fetcher(url);
  if (!res.ok) throw new Error(`Slot file could not be loaded (${res.status})`);
  const bytes = await res.arrayBuffer();
  const file = JSON.parse(new TextDecoder().decode(bytes)) as SlotFile;
  if (file.format !== "imd-christmas-tree-slots" || file.slots.length !== file.count || file.count !== 10000) throw new Error("Slot file is malformed");
  return { file, sha256: await sha256Hex(bytes) };
}

/** Fixture ornaments for the clearly labelled performance fixtures (#fixture=0|100|10000). */
export function fixtureOrnaments(n: number) {
  const out: { slot: number; kind: number; color: number; owner: `0x${string}`; wish: string }[] = [];
  const palette = [0xc8102e, 0xffd36b, 0x0f8a5f, 0xf5f1e6, 0x1f5fbf, 0xb8860b, 0x7b2cbf];
  const step = n >= 10000 ? 1 : Math.max(1, Math.floor(10000 / Math.max(1, n)));
  for (let i = 0; i < n; i++) {
    const slot = (i * step) % 10000;
    out.push({ slot, kind: (i % 7) + 1, color: palette[(i * 3) % palette.length], owner: "0x000000000000000000000000000000000000f1c7", wish: `Fixture wish ${i}` });
  }
  return out;
}

/** Radius of the picking sphere around each slot's ornament centre (model units). */
export const PICK_RADIUS = 0.036;

/**
 * Slot picking shared by every view distance: a ray is tested against a sphere at each candidate
 * slot's ornament centre from the slot file, never against the LOD render meshes, so the same ray
 * resolves to the same slot whichever ornament or tree LOD is drawn. Among the spheres the ray
 * enters within one diameter of the first entry, the slot whose centre lies closest to the ray wins.
 */
export function pickSlot(
  origin: readonly [number, number, number], dir: readonly [number, number, number],
  slots: readonly (readonly number[])[], candidates: Iterable<number>, radius = PICK_RADIUS,
): number | null {
  const len = Math.hypot(dir[0], dir[1], dir[2]) || 1;
  const dx = dir[0] / len, dy = dir[1] / len, dz = dir[2] / len, r2 = radius * radius;
  const hits: { slot: number; t: number; d2: number }[] = [];
  for (const id of candidates) {
    const s = slots[id]; if (!s) continue;
    const ox = s[3] - origin[0], oy = s[4] - origin[1], oz = s[5] - origin[2];
    const along = ox * dx + oy * dy + oz * dz;
    const d2 = ox * ox + oy * oy + oz * oz - along * along;
    if (d2 > r2 || along < 0) continue;
    hits.push({ slot: id, t: along - Math.sqrt(r2 - d2), d2 });
  }
  if (!hits.length) return null;
  const first = Math.min(...hits.map((h) => h.t));
  let best = null as { slot: number; d2: number } | null;
  for (const h of hits) if (h.t <= first + 2 * radius && (!best || h.d2 < best.d2 || (h.d2 === best.d2 && h.slot < best.slot))) best = h;
  return best!.slot;
}

/** Parse the slot field: an integer 0-9999 written in digits, else null. */
export function parseSlot(text: string): number | null {
  const t = text.trim();
  if (!/^\d{1,4}$/.test(t)) return null;
  const n = Number(t);
  return n >= 0 && n < 10000 ? n : null;
}

/**
 * Central stem of the fir as a tapered cylinder (model units, measured from the LOD0 Trunk mesh's
 * innermost vertices): radius 0.14 at the ground narrowing to 0.03 at the crown.
 */
export function trunkRadius(y: number) {
  if (y < 0 || y > 10.6) return 0;
  return Math.max(0.03, 0.14 * (1 - y / 10.5));
}

/**
 * True when the straight segment from the eye to the slot's ornament passes through the stem. The
 * segment's closest approach to the vertical axis is compared with the stem radius at that height;
 * the last 6 cm before the ornament are ignored, since crown slots sit almost against the stem.
 */
export function hiddenByTrunk(eye: readonly [number, number, number], slot: readonly number[]) {
  const [ex, ey, ez] = eye, dx = slot[3] - ex, dy = slot[4] - ey, dz = slot[5] - ez;
  const len = Math.hypot(dx, dy, dz); if (len < 1e-6) return false;
  const kMax = Math.max(0, 1 - 0.06 / len), flat = dx * dx + dz * dz;
  let k = flat > 1e-12 ? -(ex * dx + ez * dz) / flat : 0;
  k = Math.min(kMax, Math.max(0, k));
  const x = ex + dx * k, y = ey + dy * k, z = ez + dz * k;
  return Math.hypot(x, z) < trunkRadius(y);
}

export interface ScreenHit { slot: number; px: number; depth: number }
export interface ScreenPick { slot: number | null; choices: number[] }

/**
 * Touch-friendly picking in screen space. Each candidate slot is projected to CSS pixels; any within
 * `radiusPx` of the tap counts, except slots `hidden` reports (default: the stem cylinder; the scene
 * passes a test against the woody branch mesh as well). One clear nearest hit wins.
 * When the next hit is within `ambiguityPx` of the nearest (on screen) the pick is ambiguous and the
 * nearest few are returned as choices for the visitor; nothing is selected until they choose.
 */
export function pickScreen(
  tap: { x: number; y: number }, candidates: Iterable<number>, slots: readonly (readonly number[])[],
  project: (slot: readonly number[]) => { x: number; y: number; depth: number } | null,
  eye: readonly [number, number, number], radiusPx = 22, ambiguityPx = 6, maxChoices = 5,
  hidden: (slot: readonly number[]) => boolean = (s) => hiddenByTrunk(eye, s),
): ScreenPick {
  const hits: ScreenHit[] = [];
  for (const id of candidates) {
    const s = slots[id]; if (!s) continue;
    const p = project(s); if (!p) continue;
    const d = Math.hypot(p.x - tap.x, p.y - tap.y);
    if (d <= radiusPx) hits.push({ slot: id, px: d, depth: p.depth });
  }
  const visible = hits.filter((h) => !hidden(slots[h.slot]))
    .sort((a, b) => a.px - b.px || a.depth - b.depth || a.slot - b.slot);
  if (!visible.length) return { slot: null, choices: [] };
  if (visible.length === 1 || visible[1].px - visible[0].px > ambiguityPx) return { slot: visible[0].slot, choices: [] };
  return { slot: null, choices: visible.slice(0, maxChoices).map((h) => h.slot) };
}
