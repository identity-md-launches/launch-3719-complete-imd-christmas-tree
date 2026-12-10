// Small original meme-style frogs (big droopy-lidded eyes, wide lips) who live in the courtyard.
// Each has one looping activity: walking, reading an IMD newspaper, carrying a lantern, dancing or
// arranging gifts. Frogs are decoration only: their meshes never raycast, they are not in any slot or
// ornament list, and they are not counted anywhere in the activity figures.
import * as THREE from "three";
import { BENCH_ANGLES, BENCH_R, PATH_W, WALK_R, blobShadowMaterial } from "./courtyard";

export type Activity = "walk" | "read" | "lantern" | "dance" | "gifts";

const mat = (color: number, rough = 0.55, extra: THREE.MeshStandardMaterialParameters = {}) => new THREE.MeshStandardMaterial({ color, roughness: rough, ...extra });
const SKIN = mat(0x4f9a3a), SKIN_DARK = mat(0x3b7a2b), BELLY = mat(0xc9d98a), LIP = mat(0x9c3b2c, 0.4);
const EYE = mat(0xf4f1e6, 0.3), PUPIL = mat(0x101010, 0.2);
const SHADOW = blobShadowMaterial();

function newspaperTexture() {
  const cv = document.createElement("canvas"); cv.width = 256; cv.height = 160;
  const c = cv.getContext("2d")!;
  c.fillStyle = "#efe9d8"; c.fillRect(0, 0, 256, 160);
  c.fillStyle = "#1a1a1a"; c.font = "700 34px Georgia, serif"; c.textAlign = "center"; c.fillText("THE IMD TIMES", 128, 38);
  c.fillRect(12, 48, 232, 3);
  c.font = "700 15px Georgia, serif"; c.fillText("Tree lights up the courtyard", 128, 70);
  c.fillStyle = "#555";
  for (let col = 0; col < 3; col++) for (let l = 0; l < 7; l++) c.fillRect(14 + col * 78, 84 + l * 10, 68 - ((l * 13 + col * 7) % 18), 4);
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const PAPER = new THREE.MeshStandardMaterial({ map: newspaperTexture(), roughness: 0.9, side: THREE.DoubleSide });
const IRON = mat(0x17140f, 0.45, { metalness: 0.6 });
const GLOW = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffc56b).multiplyScalar(2.4) });
const GIFT = mat(0x8a1426, 0.45), RIBBON = mat(0xffd36b, 0.25, { metalness: 0.85 });

interface Rig {
  root: THREE.Group; body: THREE.Group; head: THREE.Group;
  armL: THREE.Group; armR: THREE.Group; legL: THREE.Group; legR: THREE.Group;
  prop: THREE.Group | null; glow?: THREE.Mesh;
}

const sphere = (r: number, m: THREE.Material, seg: number) => new THREE.Mesh(new THREE.SphereGeometry(r, seg, Math.max(4, Math.round(seg * 0.7))), m);

/**
 * About 0.55 m tall; the soles of the feet sit at y = 0 of the root. `detailed` false builds the light
 * distance frog: the same silhouette (body, wide head, two big eyes, legs, arms) at 6 segments and
 * without lids, pupils, lips or belly, so it stays recognizably a frog for a fraction of the triangles.
 */
function makeFrog(seg = 14, detailed = true): Rig {
  const root = new THREE.Group(), body = new THREE.Group(), head = new THREE.Group();
  root.add(body);
  const torso = sphere(0.17, SKIN, seg); torso.scale.set(1, 0.95, 0.85); torso.position.y = 0.22; body.add(torso);
  if (detailed) { const belly = sphere(0.13, BELLY, seg); belly.scale.set(1, 1.05, 0.6); belly.position.set(0, 0.2, 0.08); body.add(belly); }
  head.position.set(0, 0.38, 0.02); body.add(head);
  const skull = sphere(0.15, SKIN, seg); skull.scale.set(1.3, 0.78, 1.05); head.add(skull);
  for (const s of [-1, 1]) {
    const eye = sphere(0.068, EYE, seg); eye.position.set(s * 0.085, 0.09, 0.07); head.add(eye);
    if (!detailed) { const dot = sphere(0.032, PUPIL, 4); dot.position.set(s * 0.08, 0.085, 0.125); head.add(dot); continue; }
    const pupil = sphere(0.03, PUPIL, 8); pupil.position.set(s * 0.08, 0.085, 0.13); head.add(pupil);
    // heavy half-closed lid: the meme look
    const lid = new THREE.Mesh(new THREE.SphereGeometry(0.073, seg, 6, 0, Math.PI * 2, 0, Math.PI * 0.42), SKIN_DARK);
    lid.position.copy(eye.position); lid.rotation.x = 0.55; head.add(lid);
  }
  if (detailed) {
  const lips = new THREE.Mesh(new THREE.TorusGeometry(0.115, 0.016, 6, 18, Math.PI), LIP);
  lips.rotation.set(Math.PI, 0, 0); lips.position.set(0, -0.005, 0.11); lips.scale.set(1, 0.38, 1); head.add(lips);
  }
  const limb = (side: number, arm: boolean) => {
    const pivot = new THREE.Group();
    if (arm) {
      pivot.position.set(side * 0.15, 0.29, 0.03);
      const a = new THREE.Mesh(new THREE.CapsuleGeometry(0.03, 0.13, detailed ? 3 : 1, detailed ? 8 : 5), SKIN); a.position.y = -0.08; pivot.add(a);
      const hand = sphere(0.037, SKIN, detailed ? 8 : 5); hand.position.y = -0.17; pivot.add(hand);
      pivot.rotation.z = side * 0.25;
      body.add(pivot);
    } else {
      pivot.position.set(side * 0.09, 0.12, 0);
      const thigh = sphere(0.075, SKIN, seg); thigh.scale.set(0.9, 1.1, 1.2); thigh.position.set(side * 0.03, -0.03, -0.01); pivot.add(thigh);
      const foot = sphere(0.06, SKIN_DARK, detailed ? 10 : 5); foot.scale.set(1.2, 0.38, 1.6); foot.position.set(side * 0.02, -0.098, 0.05); pivot.add(foot);
      root.add(pivot);
    }
    return pivot;
  };
  const shadow = new THREE.Mesh(new THREE.CircleGeometry(0.22, detailed ? 16 : 8), SHADOW);
  shadow.rotation.x = -Math.PI / 2; shadow.position.y = 0.004; root.add(shadow);
  return { root, body, head, armL: limb(-1, true), armR: limb(1, true), legL: limb(-1, false), legR: limb(1, false), prop: null };
}

function newspaper() {
  const g = new THREE.Group();
  for (const s of [-1, 1]) {
    const page = new THREE.Mesh(new THREE.PlaneGeometry(0.17, 0.22), PAPER);
    page.position.set(s * 0.083, 0, 0); page.rotation.y = -s * 0.28;
    (page.geometry.attributes.uv as THREE.BufferAttribute).set(s < 0 ? [0, 1, 0.5, 1, 0, 0, 0.5, 0] : [0.5, 1, 1, 1, 0.5, 0, 1, 0]);
    g.add(page);
  }
  return g;
}

function lantern(): [THREE.Group, THREE.Mesh] {
  const g = new THREE.Group();
  const handle = new THREE.Mesh(new THREE.TorusGeometry(0.035, 0.006, 4, 10, Math.PI), IRON); handle.position.y = 0.0; g.add(handle);
  const cap = new THREE.Mesh(new THREE.ConeGeometry(0.055, 0.05, 4), IRON); cap.position.y = -0.03; cap.rotation.y = Math.PI / 4; g.add(cap);
  const glass = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.09, 0.065), GLOW); glass.position.y = -0.1; g.add(glass);
  const base = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.015, 0.08), IRON); base.position.y = -0.152; g.add(base);
  return [g, glass];
}

function smallGift() {
  const g = new THREE.Group();
  const box = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.16, 0.2), GIFT); box.position.y = 0.08; g.add(box);
  // ribbons stand on the same base as the box, so the gift's lowest point is its origin
  const r1 = new THREE.Mesh(new THREE.BoxGeometry(0.205, 0.165, 0.035), RIBBON); r1.position.y = 0.0825; g.add(r1);
  const r2 = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.165, 0.205), RIBBON); r2.position.y = 0.0825; g.add(r2);
  return g;
}

/** Where an arranged gift rests and how far it has been lifted toward the hands (0 resting, 1 held). */
interface GiftState { rest: THREE.Vector3; lift: number; yaw: number }
interface Frog { rig: Rig; far: Rig; lod: THREE.LOD; activity: Activity; phase: number; speed: number; update: (t: number) => void; gift?: GiftState }

/** Distance the body advances per full walk cycle (two steps), matched to the leg swing so feet do not slide. */
export const STRIDE = 0.21;
/** Courtyard paving height; the bench seat top is 0.475. */
const GROUND = 0.012;
/** Beyond this camera distance (m) a frog switches to its light model. Measured per frog. */
export const FROG_FAR = 14;

const POSED: (keyof Rig)[] = ["body", "head", "armL", "armR", "legL", "legR"];
/** Copy the near rig's joint pose onto the light rig. */
function copyPose(from: Rig, to: Rig) {
  for (const k of POSED) {
    const a = from[k] as THREE.Group, b = to[k] as THREE.Group;
    b.position.copy(a.position); b.rotation.copy(a.rotation);
  }
}

const tri = (x: number) => 1 - Math.abs(((x % 2) + 2) % 2 - 1); // 0..1..0 over a period of 2
const smooth = (x: number) => x * x * (3 - 2 * x);

// Foot ellipsoid relative to its hip pivot (see makeFrog): centre (y, z) and radii (vertical, fore-aft).
const FOOT_Y = -0.098, FOOT_Z = 0.05, FOOT_RY = 0.06 * 0.38, FOOT_RZ = 0.06 * 1.6, HIP_Y = 0.12;
/**
 * Pose one leg so the foot centre sits `z` m ahead of the root at a sole height that does not depend on
 * the leg's pitch: the hip pivot slides and rises to cancel what the pitch does to the foot, so a foot in
 * stance stays exactly where it was put down.
 */
function placeFoot(leg: THREE.Group, z: number, pitch: number, lift: number) {
  const c = Math.cos(pitch), s = Math.sin(pitch);
  const fy = FOOT_Y * c - FOOT_Z * s, fz = FOOT_Y * s + FOOT_Z * c; // foot centre after the pitch
  const half = Math.hypot(FOOT_RY * c, FOOT_RZ * s); // half height of the pitched sole
  leg.rotation.set(pitch, 0, 0);
  leg.position.y = HIP_Y + (FOOT_Y - FOOT_RY) - (fy - half) + lift;
  leg.position.z = z - fz;
}

/**
 * `travelled` is the distance walked in metres. Each foot spends half the cycle in stance, moving back
 * relative to the body exactly as far as the body moves forward (so it stays planted on the paving), and
 * half in swing, lifted clear and carried forward. One cycle covers STRIDE * amp.
 */
function walkCycle(rig: Rig, travelled: number, amp = 1) {
  const stride = STRIDE * amp;
  stepCycle(rig, travelled / stride, stride / 2, amp);
}

/** The walk pose at `cyc` cycles with steps `step` m long. Whole and half cycles are footfalls: both feet down. */
function stepCycle(rig: Rig, cyc: number, step: number, amp: number) {
  const ph = cyc * Math.PI * 2, s = Math.sin(ph);
  for (const [leg, off] of [[rig.legL, 0], [rig.legR, 0.5]] as const) {
    const u = (((cyc + off) % 1) + 1) % 1;
    let z: number, lift = 0;
    if (u < 0.5) z = FOOT_Z + step / 2 - step * (u / 0.5); // stance: planted, the body passes over it
    else {
      // swing: in world space the foot eases from where it lifted to its next footprint (two steps ahead),
      // so it leaves and lands with zero ground speed; minus the body's own advance, in body space
      const v = (u - 0.5) / 0.5;
      z = FOOT_Z - step / 2 + 2 * step * smooth(v) - step * v; lift = Math.sin(v * Math.PI) * 0.03 * amp;
    }
    placeFoot(leg, z, -(z - FOOT_Z) * 2.2 - lift * 3, lift);
  }
  rig.legL.position.x = -0.09; rig.legR.position.x = 0.09;
  rig.body.position.y = Math.abs(s) * 0.022 * amp; // highest over mid-stance, level with standing at each footfall
  rig.body.rotation.z = s * 0.06 * amp;
  rig.armL.rotation.x = s * 0.45 * amp; rig.armR.rotation.x = -s * 0.45 * amp;
}

/** Standing pose: legs straight under the body. */
function stand(rig: Rig) {
  rig.legL.rotation.set(0, 0, 0); rig.legR.rotation.set(0, 0, 0);
  rig.legL.position.set(-0.09, 0.12, 0); rig.legR.position.set(0.09, 0.12, 0);
  rig.body.position.set(0, 0, 0); rig.body.rotation.set(0, 0, 0);
}

const v3 = new THREE.Vector3(), m4 = new THREE.Matrix4();
/**
 * Lowest point of both legs relative to the root, from the posed vertices themselves (not the corners of
 * transformed bounding boxes, which sit below the real soles once a leg pitches).
 */
function feetLow(rig: Rig) {
  rig.root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(rig.root.matrixWorld).invert();
  let low = Infinity;
  for (const leg of [rig.legL, rig.legR]) leg.traverse((o) => {
    const m = o as THREE.Mesh; if (!m.isMesh) return;
    m4.multiplyMatrices(inv, m.matrixWorld);
    const pos = m.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) low = Math.min(low, v3.fromBufferAttribute(pos, i).applyMatrix4(m4).y);
  });
  return low;
}

/** Body-space point between the hands where a carried gift's centre sits. */
const HOLD = new THREE.Vector3(0, 0.12, 0.27);
/** Height of the gift's centre above its base (box and ribbons stand on y = 0 of the gift group). */
const GIFT_HALF = 0.0825;

export class FrogTroupe {
  readonly group = new THREE.Group();
  readonly frogs: Frog[] = [];

  constructor(giftSpots: THREE.Vector3[]) {
    // two walkers on the plaza ring, one in each direction
    this.add("walk", 0, 1, (f, t) => this.walkRing(f, t, WALK_R, 1));
    this.add("walk", 3.1, 0.8, (f, t) => this.walkRing(f, t, WALK_R + 0.9, -1));
    // readers on a front and a rear bench
    this.add("read", 0, 1, (f, t) => this.read(f, t, BENCH_ANGLES[0]));
    this.add("read", 1.7, 1, (f, t) => this.read(f, t, BENCH_ANGLES[5]));
    // lantern carriers along the front and the side path
    this.add("lantern", 0, 1, (f, t) => this.lanternWalk(f, t, 0));
    this.add("lantern", 4, 0.9, (f, t) => this.lanternWalk(f, t, Math.PI / 2));
    // dancers beside the gift piles (one in front, one behind)
    this.add("dance", 0, 1, (f, t) => this.dance(f, t, new THREE.Vector3(Math.sin(0.35) * 4.5, 0, Math.cos(0.35) * 4.5)));
    this.add("dance", 0.8, 1.1, (f, t) => this.dance(f, t, new THREE.Vector3(Math.sin(3.4) * 4.6, 0, Math.cos(3.4) * 4.6)));
    // gift arrangers at both piles
    giftSpots.forEach((s, i) => this.add("gifts", i * 2.3, 1, (f, t) => this.arrange(f, t, s)));
    this.group.traverse((o) => { o.raycast = () => {}; });
  }

  /** Current detail level of each frog, chosen from that frog's own distance to the camera. */
  levels() { return this.frogs.map((f) => ({ activity: f.activity, level: f.lod.getCurrentLevel() })); }

  private add(activity: Activity, phase: number, speed: number, fn: (f: Frog, t: number) => void) {
    const rig = makeFrog(14), far = makeFrog(6, false);
    // The LOD node itself carries the frog's placement, so THREE.LOD measures each frog's own
    // distance; the rigs sit at its origin. (Before, every LOD stayed at the world origin.)
    const lod = new THREE.LOD(); lod.addLevel(rig.root, 0); lod.addLevel(far.root, FROG_FAR);
    const f: Frog = { rig, far, lod, activity, phase, speed, update: () => {} };
    f.update = (t) => {
      fn(f, t * speed + phase);
      lod.position.copy(rig.root.position); lod.rotation.copy(rig.root.rotation);
      rig.root.position.set(0, 0, 0); rig.root.rotation.set(0, 0, 0);
      // Ground contact: lift or lower so the lower foot rests on the paving (seated readers keep the seat).
      if (activity !== "read" && !(activity === "dance" && this.airborne)) {
        lod.position.y = GROUND - feetLow(rig);
      }
      copyPose(rig, far);
      far.root.position.copy(rig.root.position);
      if (f.gift) this.placeGift(f, f.gift);
    };
    if (activity === "read") {
      // both rigs hold the paper at the same body-relative spot; update() copies the page turn to the far one
      rig.prop = newspaper(); rig.body.add(rig.prop); rig.prop.position.set(0, 0.25, 0.2); rig.prop.rotation.x = -0.35;
      far.prop = newspaper(); far.body.add(far.prop); far.prop.position.copy(rig.prop.position); far.prop.rotation.copy(rig.prop.rotation);
    }
    if (activity === "lantern") {
      const [g, glass] = lantern(); rig.prop = g; rig.glow = glass; g.position.y = -0.17; g.scale.setScalar(0.85); rig.armR.add(g);
      const [fg] = lantern(); fg.position.y = -0.17; fg.scale.setScalar(0.85); far.armR.add(fg); far.prop = fg;
    }
    if (activity === "gifts") { rig.prop = smallGift(); this.group.add(rig.prop); }
    this.group.add(lod);
    this.frogs.push(f);
  }

  /** True while drawing still poses (reduced motion): no hops, legs planted. */
  private still = false;
  /** Set by the dance pose for the frame: a hop leaves the ground on purpose. */
  private airborne = false;

  /** Advance every frog; with `still` (reduced motion) each holds one standing, grounded pose. */
  update(t: number, camera: THREE.Camera, still = false) {
    this.still = still;
    for (const f of this.frogs) {
      f.update(t);
      if (f.far.prop && f.rig.prop) f.far.prop.rotation.copy(f.rig.prop.rotation);
      f.lod.updateMatrixWorld(true);
      f.lod.update(camera);
    }
  }

  /** Lowest point of each frog's feet in world space (should be on the ground or seat). For checks. */
  feet() {
    return this.frogs.map((f) => {
      f.lod.updateMatrixWorld(true);
      const box = new THREE.Box3();
      for (const leg of [f.rig.legL, f.rig.legR]) box.expandByObject(leg, true); // vertex-precise soles
      return { activity: f.activity, minY: box.min.y, rootY: f.rig.root.position.y };
    });
  }

  private walkRing(f: Frog, t: number, radius: number, dir: number) {
    const a = (t * 0.12 * dir) % (Math.PI * 2);
    const r = f.rig.root;
    r.position.set(Math.sin(a) * radius, 0.012, Math.cos(a) * radius);
    r.rotation.y = a + (dir > 0 ? Math.PI / 2 : -Math.PI / 2);
    // the stride is driven by the unwrapped distance walked: the angle wraps every lap, the gait must not
    if (this.still) stand(f.rig); else walkCycle(f.rig, Math.abs(t * 0.12) * radius);
    f.rig.head.rotation.y = this.still ? 0 : Math.sin(t * 0.7) * 0.25;
  }

  private read(f: Frog, t: number, benchAngle: number) {
    const r = f.rig.root;
    // seated on the slats (seat top at 0.475): the thighs rest on the seat, the feet hang in front
    r.position.set(Math.sin(benchAngle) * (BENCH_R - 0.05), 0.475 - 0.06, Math.cos(benchAngle) * (BENCH_R - 0.05));
    r.rotation.y = benchAngle + Math.PI;
    f.rig.legL.rotation.x = f.rig.legR.rotation.x = -1.2;
    f.rig.legL.position.set(-0.09, 0.08, 0.05); f.rig.legR.position.set(0.09, 0.08, 0.05);
    f.rig.armL.rotation.set(-1.15, 0, -0.35); f.rig.armR.rotation.set(-1.15, 0, 0.35);
    const turn = tri(t * 0.25) > 0.92 ? Math.sin((tri(t * 0.25) - 0.92) * 40) * 0.25 : 0;
    f.rig.prop!.rotation.set(-0.35, turn, 0);
    f.rig.head.rotation.x = 0.25 + Math.sin(t * 1.3) * 0.04; // reading line by line
    f.rig.head.rotation.y = Math.sin(t * 2.6) * 0.12;
  }

  private lanternWalk(f: Frog, t: number, pathAngle: number) {
    const from = 9.6, to = 19, period = 2 * (to - from) / 0.8;
    const u = tri((t / period) * 2);
    const d = from + (to - from) * smooth(u);
    // Turning round at each end of the path: a half turn spread over TURN_W of the period, while the frog
    // is all but stopped, instead of flipping 180 degrees in one frame. `turns` counts completed half turns.
    const TURN_W = 0.04, q = t / period + 0.25, fq = q - Math.floor(q);
    const ramp = (c: number) => smooth(THREE.MathUtils.clamp((fq - c) / TURN_W + 0.5, 0, 1));
    const turns = 2 * Math.floor(q) + ramp(0.25) + ramp(0.75);
    const off = PATH_W * 0.22;
    const r = f.rig.root;
    r.position.set(Math.sin(pathAngle) * d + Math.cos(pathAngle) * off, 0.014, Math.cos(pathAngle) * d - Math.sin(pathAngle) * off);
    r.rotation.y = pathAngle + Math.PI * (turns + 1);
    // distance walked so far along the out-and-back path, plus small steps while turning: drives the legs
    const lap = Math.floor((t / period) * 2) * (to - from), travelled = lap + Math.abs(d - (Math.floor((t / period) * 2) % 2 ? to : from)) + turns * Math.PI * 0.11;
    if (this.still) stand(f.rig); else walkCycle(f.rig, travelled, 0.9);
    // arm raised forward; the lantern hangs from the hand with its base clear of the paving
    const swing = this.still ? 0 : Math.sin((travelled / STRIDE) * Math.PI * 2) * 0.1;
    f.rig.armR.rotation.set(-0.9, 0, 0.15);
    f.rig.prop!.rotation.set(0.9 + swing, 0, -0.15); // cancels the arm angle: the lantern stays upright
    if (f.rig.glow) (f.rig.glow.material as THREE.MeshBasicMaterial).color.setScalar(1).multiply(new THREE.Color(0xffc56b)).multiplyScalar(2.2 + Math.sin(t * 13) * 0.25);
  }

  private dance(f: Frog, t: number, at: THREE.Vector3) {
    const r = f.rig.root;
    const hop = this.still ? 0 : Math.max(0, Math.sin(t * 6));
    this.airborne = hop > 0.02;
    r.position.set(at.x, GROUND + hop * 0.09, at.z);
    r.rotation.y = Math.atan2(at.x, at.z) + Math.PI + Math.sin(t * 1.5) * 1.2;
    f.rig.body.rotation.z = Math.sin(t * 3) * 0.18;
    f.rig.legL.position.set(-0.09, 0.12, 0); f.rig.legR.position.set(0.09, 0.12, 0); f.rig.body.position.set(0, 0, 0);
    f.rig.armL.rotation.set(0, 0, -2.4 + Math.sin(t * 6) * 0.4); f.rig.armR.rotation.set(0, 0, 2.4 - Math.sin(t * 6 + 1) * 0.4);
    if (this.still) { f.rig.body.rotation.z = 0; f.rig.armL.rotation.set(0, 0, -2.2); f.rig.armR.rotation.set(0, 0, 2.2); }
    f.rig.legL.rotation.x = -hop * 0.35; f.rig.legR.rotation.x = -hop * 0.25;
    f.rig.head.rotation.z = Math.sin(t * 3 + 0.5) * 0.15;
  }

  /**
   * Carries one small gift between two spots beside a pile: bends to pick it up, carries it, bends to set
   * it down, then walks round it to the far side and carries it back on the next loop.
   */
  private arrange(f: Frog, t: number, spot: THREE.Vector3) {
    const out = new THREE.Vector3(spot.x, 0, spot.z).normalize(), side = new THREE.Vector3(out.z, 0, -out.x);
    const A = spot.clone().addScaledVector(side, -0.55).addScaledVector(out, 0.45);
    const B = spot.clone().addScaledVector(side, 0.75).addScaledVector(out, 0.55);
    const period = 8, k = (((t % period) + period) % period) / period;
    const forward = Math.floor(t / period) % 2 === 0;
    const [P, Q] = forward ? [A, B] : [B, A];
    const d = Q.clone().sub(P).normalize(), reachD = 0.28;
    // 0-.15 bend at P, .15-.5 carry to Q, .5-.65 bend at Q, .65-1 walk round the gift to face back
    let pos: THREE.Vector3, face = d.clone(), bend = 0, carrying = false;
    if (k < 0.15) { pos = P.clone().addScaledVector(d, -reachD); bend = Math.sin((k / 0.15) * Math.PI); carrying = k > 0.075; }
    else if (k < 0.5) { pos = P.clone().lerp(Q, smooth((k - 0.15) / 0.35)).addScaledVector(d, -reachD); carrying = true; }
    else if (k < 0.65) { pos = Q.clone().addScaledVector(d, -reachD); bend = Math.sin(((k - 0.5) / 0.15) * Math.PI); carrying = k < 0.575; }
    else {
      const th = smooth((k - 0.65) / 0.35) * Math.PI;
      const v = d.clone().multiplyScalar(-1).applyAxisAngle(new THREE.Vector3(0, 1, 0), th);
      pos = Q.clone().addScaledVector(v, reachD); face = v.clone().multiplyScalar(-1);
    }
    const r = f.rig.root;
    r.position.set(pos.x, 0.012, pos.z);
    r.rotation.y = Math.atan2(face.x, face.z);
    // Steps this loop: a whole number of steps for the carry and for the half circle round the gift, an even
    // total, so each walk ends on a footfall (body level, both feet down) and the next loop starts in step.
    // While bending the frog keeps that footfall stance; at P it eases from the walk-round step length to
    // the carry step length.
    const leg = P.distanceTo(Q), arc = Math.PI * reachD, half = (STRIDE * 0.7) / 2;
    const nA = Math.max(1, Math.round(leg / half));
    let nB = Math.max(1, Math.round(arc / half)); if ((nA + nB) % 2) nB += arc / half > nB || nB === 1 ? 1 : -1;
    const stepA = leg / nA, stepB = arc / nB;
    const [steps, stepLen] = k < 0.15 ? [0, stepB + (stepA - stepB) * smooth(k / 0.15)]
      : k < 0.5 ? [nA * smooth((k - 0.15) / 0.35), stepA]
      : k < 0.65 ? [nA, stepA] : [nA + nB * smooth((k - 0.65) / 0.35), k < 0.66 ? stepA + (stepB - stepA) * smooth((k - 0.65) / 0.01) : stepB];
    if (this.still) stand(f.rig);
    else stepCycle(f.rig, steps / 2, stepLen, 0.7);
    f.rig.body.rotation.x = bend * 0.6;
    if (this.still) bend = 0;
    f.rig.body.rotation.x = bend * 0.6;
    const reach = carrying ? -1.1 : -0.2 - bend * 0.9;
    f.rig.armL.rotation.set(reach, 0, -0.3); f.rig.armR.rotation.set(reach, 0, 0.3);
    // Lift: 0 while the gift rests, rising smoothly to 1 (in the hands) from the deepest bend to upright at
    // P, and falling back the same way at Q. The gift itself is placed after the frog is grounded.
    const lift = this.still ? 0 : k < 0.075 ? 0 : k < 0.15 ? smooth((k - 0.075) / 0.075) : k < 0.5 ? 1 : k < 0.575 ? smooth(1 - (k - 0.5) / 0.075) : 0;
    const rest = k < 0.15 ? P : Q;
    f.gift = { rest: new THREE.Vector3(rest.x, GROUND, rest.z), lift, yaw: Math.atan2(d.x, d.z) };
  }

  /**
   * One continuous world-space move between the resting spot and the hands, using the frog's final
   * grounded transform for the hand anchor; the gift's base never goes below the paving.
   */
  private placeGift(f: Frog, g: GiftState) {
    const gift = f.rig.prop!;
    gift.position.copy(g.rest);
    if (g.lift > 0) {
      f.lod.updateMatrix(); f.rig.body.updateMatrix();
      const hand = HOLD.clone().applyMatrix4(f.rig.body.matrix).applyMatrix4(f.lod.matrix);
      hand.y -= GIFT_HALF;
      gift.position.lerp(hand, g.lift);
    }
    gift.position.y = Math.max(gift.position.y, GROUND);
    gift.rotation.set(0, g.yaw, 0);
  }
}
