// The midnight emerald and gold courtyard around the tree: patterned stone paths, snow-edged planting,
// lit lanterns, benches, wrapped gifts and distant scenery on every side. Repeated props are drawn with
// one InstancedMesh per part, so the whole courtyard costs a few dozen draw calls. Every texture is
// painted on a canvas at run time: nothing here is fetched.
import * as THREE from "three";

export const PLAZA_R = 8.5;
export const BENCH_R = 7.3;
export const WALK_R = 5.4;
export const PATH_W = 3;
export const PATH_ANGLES = [0, Math.PI / 2, Math.PI, -Math.PI / 2]; // +z (front), +x, -z (rear), -x
export const BENCH_ANGLES = [0.55, 1.02, 2.12, 2.6, 3.69, 4.16, 5.26, 5.73];

/** Deterministic random numbers so the courtyard is the same on every load. */
export function rng(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

function canvasTexture(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void, srgb = true) {
  const cv = document.createElement("canvas"); cv.width = w; cv.height = h;
  draw(cv.getContext("2d")!);
  const t = new THREE.CanvasTexture(cv);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** Running-bond granite setts with a gold-flecked joint, 1 texture repeat = 2 m. */
function stoneTexture() {
  const r = rng(11);
  const t = canvasTexture(512, 512, (c) => {
    c.fillStyle = "#1b2420"; c.fillRect(0, 0, 512, 512);
    const rows = 8, rowH = 512 / rows;
    for (let y = 0; y < rows; y++) {
      const off = (y % 2) * 32, w = 64;
      for (let x = -1; x < 9; x++) {
        const tone = 52 + Math.floor(r() * 26), g = tone + 6 + Math.floor(r() * 6);
        c.fillStyle = `rgb(${tone},${g},${tone - 4})`;
        c.fillRect(x * w + off + 3, y * rowH + 3, w - 6, rowH - 6);
        c.fillStyle = "rgba(255,255,255,0.05)"; c.fillRect(x * w + off + 3, y * rowH + 3, w - 6, 4);
      }
    }
    c.fillStyle = "rgba(242,193,78,0.22)";
    for (let i = 0; i < 260; i++) c.fillRect(r() * 512, r() * 512, 1.5, 1.5);
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

function windowTexture() {
  const r = rng(5);
  return canvasTexture(128, 128, (c) => {
    c.fillStyle = "#0a1210"; c.fillRect(0, 0, 128, 128);
    for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
      const lit = r() > 0.35;
      c.fillStyle = lit ? (r() > 0.5 ? "#ffcf7a" : "#ffb85c") : "#14201c";
      c.fillRect(10 + x * 30, 10 + y * 30, 16, 18);
    }
  });
}

/** A soft round contact shadow, used under the tree, props and every frog's feet. */
export function blobShadowMaterial() {
  const t = canvasTexture(64, 64, (c) => {
    const g = c.createRadialGradient(32, 32, 2, 32, 32, 31);
    g.addColorStop(0, "rgba(0,0,0,0.7)"); g.addColorStop(1, "rgba(0,0,0,0)");
    c.fillStyle = g; c.fillRect(0, 0, 64, 64);
  });
  return new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false });
}

type Part = [THREE.BufferGeometry, THREE.Material, THREE.Matrix4];
const M = (x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) =>
  new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(sx, sy, sz));
const place = (x: number, z: number, ry: number, s = 1, y = 0) => M(x, y, z, 0, ry, 0, s, s, s);

/** One InstancedMesh per part, each instance at placement x part matrix. Decorative: never picked. */
function instanced(parts: Part[], placements: THREE.Matrix4[], colors?: THREE.Color[][]) {
  const g = new THREE.Group(), tmp = new THREE.Matrix4();
  parts.forEach(([geo, mat, local], pi) => {
    const im = new THREE.InstancedMesh(geo, mat, placements.length);
    placements.forEach((p, i) => { im.setMatrixAt(i, tmp.multiplyMatrices(p, local)); const c = colors?.[pi]?.[i]; if (c) im.setColorAt(i, c); });
    im.computeBoundingSphere();
    im.raycast = () => {};
    g.add(im);
  });
  return g;
}

export interface Courtyard {
  group: THREE.Group;
  lanternGlass: THREE.MeshBasicMaterial;
  /** World positions of the lanterns that carry a real point light. */
  lanternLights: THREE.Vector3[];
  /** Where gift piles sit (frogs arrange gifts here). */
  giftSpots: THREE.Vector3[];
}

export function buildCourtyard(): Courtyard {
  const group = new THREE.Group();
  const r = rng(2025);
  const stone = stoneTexture();

  // ---------- courtyard pavement, stone plaza with a brass inlay ring, four radial paths ----------
  const snow = new THREE.MeshStandardMaterial({ color: 0x8fa8a0, roughness: 0.95 });
  stone.repeat.set(64, 64);
  const ground = new THREE.Mesh(new THREE.CircleGeometry(95, 64),
    new THREE.MeshStandardMaterial({ map: stone, color: 0x728179, roughness: 0.95 }));
  ground.rotation.x = -Math.PI / 2; group.add(ground);

  const plazaTex = stone.clone(); plazaTex.needsUpdate = true; plazaTex.repeat.set(PLAZA_R, PLAZA_R);
  const plaza = new THREE.Mesh(new THREE.CircleGeometry(PLAZA_R, 72), new THREE.MeshStandardMaterial({ map: plazaTex, roughness: 0.55, metalness: 0.05 }));
  plaza.rotation.x = -Math.PI / 2; plaza.position.y = 0.01; group.add(plaza);
  const brass = new THREE.MeshStandardMaterial({ color: 0xd4a640, metalness: 1, roughness: 0.28 });
  for (const [a, b] of [[6.15, 6.3], [PLAZA_R - 0.18, PLAZA_R]]) {
    const ring = new THREE.Mesh(new THREE.RingGeometry(a, b, 96), brass);
    ring.rotation.x = -Math.PI / 2; ring.position.y = 0.014; group.add(ring);
  }
  // snow kerb around the plaza edge
  const kerb = new THREE.Mesh(new THREE.TorusGeometry(PLAZA_R + 0.12, 0.13, 6, 96), snow);
  kerb.rotation.x = -Math.PI / 2; kerb.scale.z = 0.6; group.add(kerb);

  const PATH_LEN = 34;
  const pathTex = stone.clone(); pathTex.needsUpdate = true; pathTex.repeat.set(PATH_W / 2, PATH_LEN / 2);
  const pathMat = new THREE.MeshStandardMaterial({ map: pathTex, roughness: 0.6 });
  for (const a of PATH_ANGLES) {
    const p = new THREE.Mesh(new THREE.PlaneGeometry(PATH_W, PATH_LEN), pathMat);
    p.rotation.set(-Math.PI / 2, 0, a);
    const mid = PLAZA_R - 0.3 + PATH_LEN / 2;
    p.position.set(Math.sin(a) * mid, 0.012, Math.cos(a) * mid);
    group.add(p);
    // snow banks along both edges of the path
    for (const side of [-1, 1]) {
      const bank = new THREE.Mesh(new THREE.CapsuleGeometry(0.16, PATH_LEN - 0.4, 3, 6), snow);
      bank.rotation.set(Math.PI / 2, 0, -a); bank.scale.set(1, 1, 0.55);
      const ox = Math.cos(a) * side * (PATH_W / 2 + 0.1), oz = -Math.sin(a) * side * (PATH_W / 2 + 0.1);
      bank.position.set(Math.sin(a) * mid + ox, 0.04, Math.cos(a) * mid + oz);
      group.add(bank);
    }
  }

  // ---------- lanterns: along every path and around the plaza ----------
  const lanternGlass = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffc56b).multiplyScalar(2.6) });
  const iron = new THREE.MeshStandardMaterial({ color: 0x14130f, metalness: 0.7, roughness: 0.45 });
  const lanternParts: Part[] = [
    [new THREE.CylinderGeometry(0.05, 0.07, 2.2, 8), iron, M(0, 1.1, 0)],
    [new THREE.CylinderGeometry(0.16, 0.12, 0.08, 8), iron, M(0, 2.24, 0)],
    [new THREE.BoxGeometry(0.24, 0.32, 0.24), lanternGlass, M(0, 2.44, 0)],
    [new THREE.ConeGeometry(0.22, 0.2, 4), iron, M(0, 2.7, 0, 0, Math.PI / 4)],
    [new THREE.CylinderGeometry(0.2, 0.2, 0.04, 8), snow, M(0, 2.8, 0)],
  ];
  const lanternAt: THREE.Matrix4[] = [], lanternLights: THREE.Vector3[] = [];
  for (const a of PATH_ANGLES) for (const d of [11, 16, 22, 29]) for (const side of [-1, 1]) {
    const ox = Math.cos(a) * side * (PATH_W / 2 + 0.55), oz = -Math.sin(a) * side * (PATH_W / 2 + 0.55);
    lanternAt.push(place(Math.sin(a) * d + ox, Math.cos(a) * d + oz, 0));
  }
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + Math.PI / 8, x = Math.sin(a) * (PLAZA_R + 0.6), z = Math.cos(a) * (PLAZA_R + 0.6);
    lanternAt.push(place(x, z, 0));
    if (i % 2 === 0) lanternLights.push(new THREE.Vector3(x, 2.44, z));
  }
  group.add(instanced(lanternParts, lanternAt));

  // ---------- benches facing the tree ----------
  const wood = new THREE.MeshStandardMaterial({ color: 0x5a3a22, roughness: 0.7 });
  const benchParts: Part[] = [
    ...[-0.18, 0, 0.18].map((z): Part => [new THREE.BoxGeometry(1.7, 0.05, 0.15), wood, M(0, 0.45, z)]),
    ...[0.62, 0.8].map((y): Part => [new THREE.BoxGeometry(1.7, 0.12, 0.04), wood, M(0, y, 0.3, -0.12)]),
    ...[-0.72, 0.72].map((x): Part => [new THREE.BoxGeometry(0.07, 0.86, 0.6), iron, M(x, 0.43, 0.03)]),
    [new THREE.BoxGeometry(1.6, 0.05, 0.2), snow, M(0, 0.9, 0.33, -0.12)],
  ];
  // the bench's front (seated side) faces -z locally; rotate it to face the tree
  const benchAt = BENCH_ANGLES.map((a) => place(Math.sin(a) * BENCH_R, Math.cos(a) * BENCH_R, a));
  group.add(instanced(benchParts, benchAt));

  // ---------- snow-edged planting beds in the four quadrants, outside the plaza ----------
  const curb = new THREE.MeshStandardMaterial({ color: 0x4b5550, roughness: 0.8 });
  const soil = new THREE.MeshStandardMaterial({ color: 0x1a120c, roughness: 1 });
  const bedParts: Part[] = [
    [new THREE.BoxGeometry(3.2, 0.42, 1.4), curb, M(0, 0.21, 0)],
    [new THREE.BoxGeometry(3.0, 0.05, 1.2), soil, M(0, 0.43, 0)],
    ...[-0.66, 0.66].map((z): Part => [new THREE.BoxGeometry(3.26, 0.08, 0.14), snow, M(0, 0.46, z)]),
    ...[-1.56, 1.56].map((x): Part => [new THREE.BoxGeometry(0.14, 0.08, 1.46), snow, M(x, 0.46, 0)]),
  ];
  const bedAt: THREE.Matrix4[] = [], shrubAt: THREE.Matrix4[] = [], capAt: THREE.Matrix4[] = [];
  for (let q = 0; q < 4; q++) for (const d of [11.2, 15.5, 20]) {
    const a = q * (Math.PI / 2) + Math.PI / 4;
    const x = Math.sin(a) * d, z = Math.cos(a) * d;
    bedAt.push(place(x, z, a + Math.PI / 2));
    for (let k = -1; k <= 1; k++) {
      const s = 0.42 + r() * 0.22, ox = Math.cos(a) * k * 0.95, oz = -Math.sin(a) * k * 0.95;
      shrubAt.push(M(x + ox, 0.46 + s * 0.7, z + oz, 0, r() * 6, 0, s, s * 1.25, s));
      capAt.push(M(x + ox, 0.46 + s * 1.45, z + oz, 0, 0, 0, s * 0.7, s * 0.25, s * 0.7));
    }
  }
  group.add(instanced(bedParts, bedAt));
  const shrubMat = new THREE.MeshStandardMaterial({ color: 0x0f3b26, roughness: 0.85, flatShading: true });
  group.add(instanced([[new THREE.IcosahedronGeometry(0.62, 1), shrubMat, new THREE.Matrix4()]], shrubAt));
  group.add(instanced([[new THREE.SphereGeometry(0.62, 10, 6), snow, new THREE.Matrix4()]], capAt));

  // ---------- wrapped gifts: a ring under the tree and two piles on the plaza ----------
  const giftColors = [0x0d6b46, 0xc99a2e, 0x8a1426, 0x123d2e, 0xe6c25a, 0x1b4a7a, 0xf1ece0];
  const ribbon = new THREE.MeshStandardMaterial({ color: 0xffd36b, metalness: 0.85, roughness: 0.25 });
  const giftPaper = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.45, metalness: 0.15 });
  const giftAt: THREE.Matrix4[] = [], giftCol: THREE.Color[] = [];
  const addGift = (x: number, z: number, s: number, ry: number, y = 0.01) => { giftAt.push(M(x, y, z, 0, ry, 0, s, s, s)); giftCol.push(new THREE.Color(giftColors[giftAt.length % giftColors.length])); };
  for (let i = 0; i < 14; i++) { const a = (i / 14) * Math.PI * 2 + 0.2, d = 2.3 + (i % 3) * 0.45; addGift(Math.sin(a) * d, Math.cos(a) * d, 0.42 + ((i * 37) % 5) * 0.07, a * 1.7); }
  const giftSpots = [new THREE.Vector3(Math.sin(-0.62) * 4.3, 0, Math.cos(-0.62) * 4.3), new THREE.Vector3(Math.sin(2.55) * 4.4, 0, Math.cos(2.55) * 4.4)];
  for (const s of giftSpots) { addGift(s.x, s.z, 0.38, 0.4); addGift(s.x + 0.35, s.z + 0.12, 0.28, 1.1); addGift(s.x + 0.08, s.z - 0.05, 0.22, 0.2, 0.31); }
  group.add(instanced([
    [new THREE.BoxGeometry(1, 0.8, 1), giftPaper, M(0, 0.4, 0)],
    [new THREE.BoxGeometry(1.02, 0.82, 0.14), ribbon, M(0, 0.4, 0)],
    [new THREE.BoxGeometry(0.14, 0.82, 1.02), ribbon, M(0, 0.4, 0)],
    [new THREE.TorusGeometry(0.12, 0.035, 6, 12), ribbon, M(-0.1, 0.86, 0, 0, Math.PI / 2, 0.5)],
    [new THREE.TorusGeometry(0.12, 0.035, 6, 12), ribbon, M(0.1, 0.86, 0, 0, Math.PI / 2, -0.5)],
  ], giftAt, [giftCol]));

  // ---------- distant scenery on all sides: forest, village, hills, stars, moon ----------
  const forestAt: THREE.Matrix4[] = [], forestSnow: THREE.Matrix4[] = [];
  for (let i = 0; i < 300; i++) {
    const a = r() * Math.PI * 2, d = 45 + r() * 24, h = 4 + r() * 9;
    const nearPath = PATH_ANGLES.some((p) => Math.abs(Math.atan2(Math.sin(a - p), Math.cos(a - p))) < 0.08) && d < 50;
    if (nearPath) continue;
    const x = Math.sin(a) * d, z = Math.cos(a) * d;
    forestAt.push(M(x, h / 2, z, 0, r() * 6, 0, h * 0.32, h, h * 0.32));
    if (i % 4 === 0) forestSnow.push(M(x, h * 0.94, z, 0, 0, 0, h * 0.055, h * 0.15, h * 0.055));
  }
  const forestMat = new THREE.MeshStandardMaterial({ color: 0x0a2a1c, roughness: 0.9, flatShading: true });
  group.add(instanced([[new THREE.ConeGeometry(1, 1, 7), forestMat, new THREE.Matrix4()]], forestAt));
  group.add(instanced([[new THREE.ConeGeometry(1, 1, 7), snow, new THREE.Matrix4()]], forestSnow));

  const windows = windowTexture();
  const houseMat = new THREE.MeshStandardMaterial({ color: 0x2a2620, roughness: 0.9, emissive: 0xffffff, emissiveMap: windows, emissiveIntensity: 1.4 });
  const roofMat = new THREE.MeshStandardMaterial({ color: 0x485750, roughness: 0.9 });
  const houseAt: THREE.Matrix4[] = [];
  for (let i = 0; i < 22; i++) {
    const a = (i / 22) * Math.PI * 2 + 0.13 + r() * 0.08, d = 46 + r() * 8, s = 2.2 + r() * 1.6;
    houseAt.push(M(Math.sin(a) * d, 0, Math.cos(a) * d, 0, a, 0, s, s * (0.9 + r() * 0.6), s));
  }
  group.add(instanced([
    [new THREE.BoxGeometry(2, 1.8, 1.6), houseMat, M(0, 0.9, 0)],
    [new THREE.CylinderGeometry(0, 1.25, 0.9, 4, 1), roofMat, M(0, 2.25, 0, 0, Math.PI / 4, 0, 1.15, 1, 0.92)],
  ], houseAt));

  const hillMat = new THREE.MeshStandardMaterial({ color: 0x2c3f3a, roughness: 1 });
  const hillAt: THREE.Matrix4[] = [];
  for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI * 2 + r() * 0.3, d = 80 + r() * 8, s = 18 + r() * 12; hillAt.push(M(Math.sin(a) * d, -s * 0.55, Math.cos(a) * d, 0, 0, 0, s * 1.6, s, s)); }
  group.add(instanced([[new THREE.SphereGeometry(1, 16, 10), hillMat, new THREE.Matrix4()]], hillAt));

  const starPos: number[] = [];
  for (let i = 0; i < 900; i++) {
    const a = r() * Math.PI * 2, el = 0.12 + r() * 1.3, d = 150;
    starPos.push(Math.cos(el) * Math.sin(a) * d, Math.sin(el) * d, Math.cos(el) * Math.cos(a) * d);
  }
  const starGeo = new THREE.BufferGeometry(); starGeo.setAttribute("position", new THREE.Float32BufferAttribute(starPos, 3));
  const stars = new THREE.Points(starGeo, new THREE.PointsMaterial({ color: 0xfff4d8, size: 1.1, sizeAttenuation: false, fog: false }));
  stars.raycast = () => {};
  group.add(stars);
  const moon = new THREE.Mesh(new THREE.SphereGeometry(4, 24, 16), new THREE.MeshBasicMaterial({ color: new THREE.Color(0xfff1c8).multiplyScalar(1.6), fog: false }));
  moon.position.set(-70, 62, -95); group.add(moon);

  // contact shadow under the tree
  const shadow = new THREE.Mesh(new THREE.CircleGeometry(3.4, 32), blobShadowMaterial());
  shadow.rotation.x = -Math.PI / 2; shadow.position.y = 0.016; group.add(shadow);

  group.traverse((o) => { o.raycast = () => {}; });
  return { group, lanternGlass, lanternLights, giftSpots };
}
