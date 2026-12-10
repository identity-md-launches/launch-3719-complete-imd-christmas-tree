// The shared tree: Balsam Fir (vinish.dev, CC BY 4.0) in two meshopt glTF LODs with external WebP
// textures, branch-hung instanced ornaments (one InstancedMesh per kind and detail level, picked per
// slot), slot markers, falling snow, warm fairy lights, the IMD star, a subtle bloom, the courtyard
// (courtyard.ts) and the decorative frogs (frogs.ts, never picked or counted).
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { hiddenByTrunk, pickScreen, pickSlot, type SlotFile } from "./slots";
import { kindGeometries, kindMaterial, S } from "./ornaments";
import { buildCourtyard } from "./courtyard";
import { FrogTroupe } from "./frogs";

export type ViewName = "front" | "side" | "rear" | "close";
/** Tree base at y = 0; the star tip is at about 11.5 m. */
const TREE_TOP = 11.55, TREE_R = 3.1, TARGET_Y = TREE_TOP / 2;

/** Diameter of the largest preview ornament (1.25x scale) in metres, and the size it must reach on screen. */
export const PREVIEW_DIAMETER = 0.07, FOCUS_MIN_PX = 48;
/**
 * Camera distance for a focused slot: about 0.5 m above and below it inside the unobstructed height,
 * but never so far that the ornament draws smaller than FOCUS_MIN_PX CSS px (so a phone with the
 * sheet open still shows the chosen kind and colour), and never closer than the orbit limit.
 */
export function focusDistance(canvasHeight: number, visFrac: number, fovDeg: number) {
  const t = Math.tan(THREE.MathUtils.degToRad(fovDeg / 2));
  const fit = 0.5 / (t * visFrac);
  const bySize = (PREVIEW_DIAMETER * canvasHeight) / (2 * t * FOCUS_MIN_PX);
  return Math.min(4.5, Math.max(0.85, Math.min(fit, bySize)));
}

export interface SceneOrnament { slot: number; kind: number; color: number }
export interface SceneStats { drawCalls: number; triangles: number; lod: number }

function starShape(outer: number, inner: number, points = 5) {
  const s = new THREE.Shape();
  for (let i = 0; i <= points * 2; i++) {
    const r = i % 2 ? inner : outer, a = (i / (points * 2)) * Math.PI * 2 + Math.PI / 2;
    const x = Math.cos(a) * r, y = Math.sin(a) * r;
    if (i === 0) s.moveTo(x, y); else s.lineTo(x, y);
  }
  return s;
}

export class TreeScene {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(40, 1, 0.05, 400);
  readonly controls: OrbitControls;
  private composer: EffectComposer;
  private bloom: UnrealBloomPass;
  private treeLod = new THREE.LOD();
  private ornamentLod = new THREE.LOD();
  private ornamentVisuals: SceneOrnament[] = [];
  /** per kind: [near, far] instanced meshes; instance index i maps to slotsByKind[kind][i] */
  private kindMeshes = new Map<number, [THREE.InstancedMesh, THREE.InstancedMesh]>();
  private slotsByKind = new Map<number, number[]>();
  private soldSlots: number[] = [];
  /** Unsold slot IDs: the only branch-mode candidates. Rebuilt with the slots and the confirmed ornaments. */
  private freeSlots: number[] = [];
  private focusedSlot: number | null = null;
  /** Unobstructed part of the canvas in CSS px (between the header and the panel). */
  private visible: { x0: number; y0: number; x1: number; y1: number } | null = null;
  private focused = false;
  private frogs: FrogTroupe;
  private fairy: THREE.InstancedMesh | null = null;
  private fairyBase: THREE.Color[] = [];
  private fly: { from: THREE.Vector3; to: THREE.Vector3; tFrom: THREE.Vector3; tTo: THREE.Vector3; t: number } | null = null;
  private view: ViewName = "front";
  private clock = 0;
  onRendered: (count: number) => void = () => {};
  private markers: THREE.InstancedMesh | null = null;
  /** The unbought ornament being previewed: the same geometry and material path as a confirmed one. */
  private preview: THREE.InstancedMesh | null = null;
  /** LOD0 woody geometry (stem and branches, the glTF "Trunk" mesh) used to hide slots behind wood. */
  private wood: THREE.Mesh | null = null;
  private woodRay = new THREE.Raycaster();
  private highlight: THREE.Mesh;
  private snow: THREE.Points;
  private slots: SlotFile | null = null;
  private reducedMotion: boolean;
  private frame = 0;
  private running = true;
  private disposed = false;
  private needsRender = true;
  private invalidate = () => { this.needsRender = true; };
  private environmentTarget: THREE.WebGLRenderTarget;
  /** The pointer that went down on the canvas itself; null when the press started on a panel. */
  private down: { x: number; y: number; id: number; touch: boolean } | null = null;
  private needleMaterials: THREE.MeshStandardMaterial[] = [];
  private motionQuery = matchMedia("(prefers-reduced-motion: reduce)");
  onPick: (slot: number, sold: boolean) => void = () => {};
  /** Several ornaments lie under one tap: the page asks the visitor which one. */
  onAmbiguous: (slots: number[]) => void = () => {};
  pickEmpty = false;

  constructor(private canvas: HTMLCanvasElement) {
    this.reducedMotion = this.motionQuery.matches;
    this.motionQuery.addEventListener("change", this.motionChanged);
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, matchMedia("(max-width: 760px)").matches ? 1.5 : 1.75));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.1;
    const night = new THREE.Color(0x06141a);
    this.scene.background = night;
    this.scene.fog = new THREE.FogExp2(night, 0.0105);
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const room = new RoomEnvironment();
    this.environmentTarget = pmrem.fromScene(room, 0.04);
    room.dispose();
    pmrem.dispose();
    this.scene.environment = this.environmentTarget.texture;
    this.scene.environmentIntensity = 0.32;

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.addEventListener("change", this.invalidate);
    this.controls.enableDamping = !this.reducedMotion;
    this.controls.minDistance = 0.8;
    this.controls.maxDistance = 80;
    this.controls.maxPolarAngle = Math.PI * 0.52;
    this.controls.autoRotate = !this.reducedMotion;
    this.controls.autoRotateSpeed = 0.25;
    this.controls.target.set(0, TARGET_Y, 0);
    this.camera.position.set(0, TARGET_Y + 2, 30);
    canvas.addEventListener("pointerdown", this.pointerDown);
    canvas.addEventListener("pointerup", this.pointerUp);
    canvas.addEventListener("pointercancel", this.pointerCancel);

    // midnight lighting: emerald sky, cool moonlight from behind, warm gold key, lantern pools
    this.scene.add(new THREE.HemisphereLight(0x6caa8d, 0x181b17, 0.75));
    const moon = new THREE.DirectionalLight(0xb1cbff, 0.65); moon.position.set(-10, 14, -12); this.scene.add(moon);
    const key = new THREE.DirectionalLight(0xffe1b4, 1.05); key.position.set(7, 11, 9); this.scene.add(key);
    const inner = new THREE.PointLight(0xffbd76, 8, 8, 1.6); inner.position.set(0, 4, 0); this.scene.add(inner);

    const court = buildCourtyard();
    this.scene.add(court.group);
    for (const p of court.lanternLights) { const l = new THREE.PointLight(0xffbf66, 7, 9, 1.8); l.position.copy(p); this.scene.add(l); }
    this.frogs = new FrogTroupe(court.giftSpots);
    this.scene.add(this.frogs.group);

    this.scene.add(this.treeLod, this.ornamentLod);
    this.addFairyLights();
    this.addTopper();
    this.snow = this.makeSnow();
    this.scene.add(this.snow);

    this.highlight = new THREE.Mesh(new THREE.TorusGeometry(S * 1.9, S * 0.18, 8, 28), new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffd36b).multiplyScalar(1.6) }));
    this.highlight.visible = false;
    this.scene.add(this.highlight);

    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.32, 0.45, 0.9);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.resize();
    addEventListener("resize", this.resize);
    if (this.reducedMotion) this.frogs.update(2.5, this.camera, true); // one still, grounded pose
    this.setView("front", false);
    this.loop();
  }

  async loadTree(urls: readonly string[], onProgress?: (p: number) => void) {
    // glTF + .bin + external same-origin WebP textures; meshopt geometry. No KTX2/Basis path.
    const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
    const [near, far] = await Promise.all(urls.map((u, i) => loader.loadAsync(u, (e) => i === 0 && e.total && onProgress?.(e.loaded / e.total))));
    if (this.disposed) {
      this.disposeMeshes(near.scene);
      this.disposeMeshes(far.scene);
      return;
    }
    for (const [gltf, dist] of [[near, 0], [far, 27]] as const) {
      gltf.scene.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        const mat = m.material as THREE.MeshStandardMaterial;
        if (m.name.includes("Needles")) {
          // dense dark-green needles: alpha cut-out from the WebP alpha channel, double sided
          mat.side = THREE.DoubleSide; mat.alphaTest = this.needleAlphaTest(); mat.color.setRGB(0.43, 0.74, 0.35);
          this.needleMaterials.push(mat);
        }
        if (m.name.includes("Trunk")) {
          mat.color.setRGB(0.85, 0.72, 0.6); // keep the bark brown under the green light
          if (dist === 0) this.wood = m;
        }
        mat.envMapIntensity = 0.45;
        m.raycast = () => {}; // picking uses the slot file, never the render meshes
      });
      this.treeLod.addLevel(gltf.scene, dist);
    }
    this.applyTreeLodDistance();
  }

  /**
   * Phones render the canopy at a lower pixel ratio, where mipmapped needle cut-outs lose coverage and
   * the tree looked sparse. A lower alpha threshold keeps the needle cards full there.
   */
  /**
   * Phones frame the whole tree from about 35 m (narrow stage), which used to drop the overview to the
   * simplified LOD1 and thinned the canopy. Narrow screens keep full LOD0 needles up to 60 m; the
   * triangle difference is about 13k, measured in the fixture runs.
   */
  private applyTreeLodDistance() {
    const far = this.treeLod.levels[1];
    if (far) far.distance = (this.canvas.clientWidth || innerWidth) <= 760 ? 60 : 27;
    this.invalidate();
  }

  private needleAlphaTest() { return (this.canvas.clientWidth || innerWidth) <= 760 ? 0.1 : 0.22; }

  /**
   * A dark inner canopy, one lathe mesh well inside the branch contact points, so gaps between needle
   * cards read as deep foliage rather than the night sky. Its profile follows the slot file: in each
   * height band it stays at 60% of the innermost 5% of slot radii, so it never covers an ornament.
   */
  private addCanopyFill(slots: SlotFile) {
    const bands = 14, y0 = 0.6, y1 = 10.4, radii: number[][] = Array.from({ length: bands }, () => []);
    for (const r of slots.slots) {
      const b = Math.floor(((r[4] - y0) / (y1 - y0)) * bands);
      if (b >= 0 && b < bands) radii[b].push(Math.hypot(r[3], r[5]));
    }
    const pts = [new THREE.Vector2(0.001, y0)];
    radii.forEach((list, b) => {
      list.sort((a, c) => a - c);
      const inner = list.length ? list[Math.floor(list.length * 0.05)] : 0.1;
      pts.push(new THREE.Vector2(Math.max(0.05, inner * 0.6), y0 + ((b + 0.5) / bands) * (y1 - y0)));
    });
    pts.push(new THREE.Vector2(0.001, y1));
    const fill = new THREE.Mesh(new THREE.LatheGeometry(pts, 18), new THREE.MeshStandardMaterial({ color: 0x173d22, roughness: 1, envMapIntensity: 0.2 }));
    fill.name = "CanopyFill";
    fill.raycast = () => {};
    this.scene.add(fill);
  }

  setSlots(slots: SlotFile) {
    this.slots = slots;
    this.addCanopyFill(slots);
    const geo = new THREE.SphereGeometry(S * 0.55, 6, 4);
    const mat = new THREE.MeshBasicMaterial({ color: 0xffd36b, transparent: true, opacity: 0.75 });
    this.markers = new THREE.InstancedMesh(geo, mat, slots.count);
    const m = new THREE.Matrix4();
    for (let i = 0; i < slots.count; i++) { const r = slots.slots[i]; m.makeTranslation(r[3], r[4], r[5]); this.markers.setMatrixAt(i, m); }
    this.markers.visible = false;
    this.scene.add(this.markers);
    this.rebuildFreeSlots();
    this.invalidate();
  }

  /** Rebuild all ornaments from confirmed chain state (or a labelled fixture). */
  setOrnaments(list: SceneOrnament[]) {
    if (!this.slots) return;
    const previous = this.ornamentVisuals;
    if (this.ornamentLod.levels.length && previous.length === list.length && list.every((item, i) =>
      item.slot === previous[i].slot && item.kind === previous[i].kind && item.color === previous[i].color,
    )) return;
    this.ornamentVisuals = list;
    this.clearOrnamentLevels();
    this.soldSlots = list.map((o) => o.slot);
    this.rebuildFreeSlots();
    const nearGroup = new THREE.Group(), farGroup = new THREE.Group();
    const byKind = new Map<number, SceneOrnament[]>();
    for (const o of list) { if (!byKind.has(o.kind)) byKind.set(o.kind, []); byKind.get(o.kind)!.push(o); }
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), p = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1), c = new THREE.Color();
    for (const [kind, items] of byKind) {
      const [gNear, gFar] = kindGeometries(kind);
      const mat = kindMaterial(kind);
      const pair: [THREE.InstancedMesh, THREE.InstancedMesh] = [new THREE.InstancedMesh(gNear, mat, items.length), new THREE.InstancedMesh(gFar, mat, items.length)];
      items.forEach((o, i) => {
        const r = this.slots!.slots[o.slot];
        p.set(r[3], r[4], r[5]); e.set(r[6], r[7], r[8]); q.setFromEuler(e); m.compose(p, q, one);
        c.setHex(o.color); // sRGB -> linear once (ColorManagement), as the cards show it
        for (const im of pair) { im.setMatrixAt(i, m); im.setColorAt(i, c); }
      });
      for (const im of pair) { im.computeBoundingSphere(); im.userData.kind = kind; }
      nearGroup.add(pair[0]); farGroup.add(pair[1]);
      this.kindMeshes.set(kind, pair);
      this.slotsByKind.set(kind, items.map((o) => o.slot));
    }
    this.ornamentLod.addLevel(nearGroup, 0);
    // Keep the lighter instances in the overview when the tree is crowded.
    this.ornamentLod.addLevel(farGroup, list.length >= 1000 ? 11 : 24, 0.08);
    this.invalidate();
    this.onRendered(this.renderedOrnaments());
    // markers: hide sold slots
    if (this.markers) {
      const sold = new Set(list.map((o) => o.slot));
      const mm = new THREE.Matrix4();
      for (let i = 0; i < this.slots.count; i++) {
        const r = this.slots.slots[i];
        if (sold.has(i)) mm.makeScale(0, 0, 0); else mm.makeTranslation(r[3], r[4], r[5]);
        this.markers.setMatrixAt(i, mm);
      }
      this.markers.instanceMatrix.needsUpdate = true;
      this.markers.computeBoundingSphere();
    }
  }

  private rebuildFreeSlots() {
    if (!this.slots) { this.freeSlots = []; return; }
    const sold = new Set(this.soldSlots);
    this.freeSlots = [];
    for (let i = 0; i < this.slots.count; i++) if (!sold.has(i)) this.freeSlots.push(i);
  }

  /** True when the slot holds a confirmed (or fixture) ornament. */
  isSold(slot: number) { return this.soldSlots.includes(slot); }
  /** Number of branches still free (branch mode offers only these). */
  freeCount() { return this.freeSlots.length; }

  /** Remove every previous ornament LOD group (near and far) and free its GPU resources. */
  private clearOrnamentLevels() {
    const materials = new Set<THREE.Material>();
    for (const level of this.ornamentLod.levels) {
      this.ornamentLod.remove(level.object);
      level.object.traverse((o) => {
        const im = o as THREE.InstancedMesh;
        if (!im.isInstancedMesh) return;
        im.geometry.dispose(); materials.add(im.material as THREE.Material); im.dispose();
      });
    }
    for (const m of materials) m.dispose();
    this.ornamentLod.levels.length = 0;
    this.kindMeshes.clear(); this.slotsByKind.clear();
  }

  /** Ornament instances drawn in the LOD level currently shown (the figure the page displays). */
  renderedOrnaments() {
    const lvl = this.ornamentLod.levels[this.ornamentLod.getCurrentLevel()] ?? this.ornamentLod.levels[0];
    return lvl ? lvl.object.children.reduce((n, c) => n + (c as THREE.InstancedMesh).count, 0) : 0;
  }

  /** Visible ornament instances in each ornament LOD level (for checks). */
  ornamentCounts() {
    return { children: this.ornamentLod.children.length, levels: this.ornamentLod.levels.map((l) => l.object.children.reduce((n, c) => n + (c as THREE.InstancedMesh).count, 0)) };
  }

  /**
   * Tell the scene which part of the canvas is not covered by the header and the panel. A focused
   * slot is projected into the centre of that area and framed to fit its height.
   */
  setObstructions(headerBottom: number, panel: { left: number; top: number; width: number } | null, bottomInset = 0) {
    const w = this.canvas.clientWidth || innerWidth, h = this.canvas.clientHeight || innerHeight;
    let x1 = w, y1 = Math.max(headerBottom + 80, h - bottomInset);
    if (panel && panel.width > 0) { if (panel.width >= w * 0.6) y1 = Math.min(y1, Math.max(headerBottom + 80, panel.top)); else x1 = Math.max(80, panel.left); }
    this.visible = { x0: 0, y0: Math.max(0, headerBottom), x1, y1 };
    this.applyViewOffset();
    // a focused slot is re-framed for the new free area (sheet opened, keyboard, rotation)
    if (this.focused && this.focusedSlot != null) this.focusSlot(this.focusedSlot, true, false);
    else if (!this.focused) this.setView(this.view, false);
  }

  private applyViewOffset() {
    this.invalidate();
    const w = this.canvas.clientWidth || innerWidth, h = this.canvas.clientHeight || innerHeight, v = this.visible;
    if (!v) { this.camera.clearViewOffset(); return; }
    const cx = (v.x0 + v.x1) / 2, cy = (v.y0 + v.y1) / 2;
    this.camera.setViewOffset(w, h, w / 2 - cx, h / 2 - cy, w, h);
  }

  /** Where a world point lands on the canvas in CSS px (for checks). */
  project(x: number, y: number, z: number) {
    this.camera.updateMatrixWorld();
    const p = new THREE.Vector3(x, y, z).project(this.camera), r = this.canvas.getBoundingClientRect();
    return { x: r.left + ((p.x + 1) / 2) * r.width, y: r.top + ((1 - p.y) / 2) * r.height };
  }

  setPickEmpty(on: boolean) { this.pickEmpty = on; if (this.markers) this.markers.visible = on; this.invalidate(); }

  setPreview(slot: number | null, kind: number, color: number) {
    this.invalidate();
    if (this.preview) {
      this.scene.remove(this.preview);
      this.preview.geometry.dispose();
      (this.preview.material as THREE.Material).dispose();
      this.preview.dispose();
      this.preview = null;
    }
    if (slot == null || !this.slots) return;
    const r = this.slots.slots[slot];
    // one instance of the confirmed kind's near geometry and material, slightly lit so it reads as a preview
    const [near, far] = kindGeometries(kind);
    far.dispose();
    const im = new THREE.InstancedMesh(near, kindMaterial(kind, true), 1);
    im.setMatrixAt(0, new THREE.Matrix4());
    im.setColorAt(0, new THREE.Color().setHex(color));
    im.position.set(r[3], r[4], r[5]); im.rotation.set(r[6], r[7], r[8]);
    im.scale.setScalar(1.25);
    im.raycast = () => {};
    this.preview = im;
    this.scene.add(im);
  }

  /** Kind and colour of the preview, for checks. */
  previewInfo() { return this.preview ? { vertices: this.preview.geometry.attributes.position.count } : null; }

  /** Highlight a slot and fly the camera to it. */
  focusSlot(slot: number | null, fly = true, animate = true) {
    this.invalidate();
    if (slot == null || !this.slots) { this.highlight.visible = false; this.focused = false; this.focusedSlot = null; return; }
    const r = this.slots.slots[slot];
    const pos = new THREE.Vector3(r[3], r[4], r[5]);
    this.highlight.position.copy(pos);
    this.highlight.lookAt(pos.x * 2, pos.y, pos.z * 2);
    this.highlight.visible = true;
    if (!fly) return;
    const out = new THREE.Vector3(pos.x, 0, pos.z).normalize();
    // Frame about 0.5 model units above and below the slot inside the unobstructed height.
    const h = this.canvas.clientHeight || innerHeight, v = this.visible;
    const visFrac = v ? Math.max(0.15, (v.y1 - v.y0) / h) : 1;
    const dist = focusDistance(h, visFrac, this.camera.fov);
    this.controls.autoRotate = false;
    this.focused = true; this.focusedSlot = slot;
    this.applyViewOffset();
    this.flyTo(pos.clone().addScaledVector(out, dist).add(new THREE.Vector3(0, dist * 0.18, 0)), pos, animate);
  }

  /** Distance that fits the whole tree and star inside the unobstructed part of the canvas. */
  fitDistance() {
    const w = this.canvas.clientWidth || innerWidth, h = this.canvas.clientHeight || innerHeight, v = this.visible ?? { x0: 0, y0: 0, x1: w, y1: h };
    const t = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    const dv = (TREE_TOP / 2) * 1.12 / (t * Math.max(0.2, (v.y1 - v.y0) / h));
    const dh = TREE_R * 1.2 / (t * Math.max(0.2, (v.x1 - v.x0) / h));
    return Math.max(dv, dh) + TREE_R * 0.6;
  }

  /** Front, side and rear frame the whole tree; close looks into the branches at mid height. */
  setView(name: ViewName, animate = true) {
    this.invalidate();
    this.view = name;
    this.focused = false; this.focusedSlot = null; this.highlight.visible = this.highlight.visible && name === "close";
    const az = name === "side" ? Math.PI / 2 : name === "rear" ? Math.PI : name === "close" ? 0.5 : 0;
    const target = name === "close" ? new THREE.Vector3(0, 4.6, 0) : new THREE.Vector3(0, TARGET_Y, 0);
    const d = name === "close" ? 6.2 : this.fitDistance();
    const el = name === "close" ? 0.12 : 0.1;
    const pos = new THREE.Vector3(Math.sin(az) * Math.cos(el) * d, target.y + Math.sin(el) * d, Math.cos(az) * Math.cos(el) * d);
    this.controls.maxDistance = Math.max(80, this.fitDistance() * 1.6);
    this.flyTo(pos, target, animate);
  }

  private flyTo(pos: THREE.Vector3, target: THREE.Vector3, animate: boolean) {
    if (!animate || this.reducedMotion) { this.fly = null; this.camera.position.copy(pos); this.controls.target.copy(target); this.controls.update(); return; }
    this.fly = { from: this.camera.position.clone(), to: pos, tFrom: this.controls.target.clone(), tTo: target, t: 0 };
  }

  get currentView() { return this.view; }
  /** Re-measure the canvas and re-frame the tree (after the panel or viewport changed). */
  refit() { this.resize(); if (!this.focused) this.setView(this.view, false); }
  resetView() { this.focusSlot(null); this.setView("front"); }

  /** Map a screen point to a slot: Raycaster builds the ray, pickSlot resolves it (same at every LOD). */
  pickAt(clientX: number, clientY: number, touch = false) {
    const hit = this.pickScreenAt(clientX, clientY, touch);
    if (hit.slot != null) this.onPick(hit.slot, this.soldSlots.includes(hit.slot));
    else if (hit.choices.length) this.onAmbiguous(hit.choices);
  }

  /**
   * Screen-space pick: slots within a finger-sized radius (22 px for touch, 12 px for a mouse) of the
   * point, minus those the stem hides. Returns one slot, or the nearest few when they are too close
   * together on screen to tell apart.
   */
  pickScreenAt(clientX: number, clientY: number, touch = false) {
    if (!this.slots) return { slot: null, choices: [] as number[] };
    this.camera.updateMatrixWorld();
    const rect = this.canvas.getBoundingClientRect(), v = new THREE.Vector3(), eye = this.camera.position;
    const candidates: Iterable<number> = this.pickEmpty ? this.freeSlots : this.soldSlots;
    return pickScreen({ x: clientX, y: clientY }, candidates, this.slots.slots, (r) => {
      v.set(r[3], r[4], r[5]).project(this.camera);
      if (v.z > 1 || v.z < -1) return null;
      return { x: rect.left + ((v.x + 1) / 2) * rect.width, y: rect.top + ((1 - v.y) / 2) * rect.height, depth: v.z };
    }, [eye.x, eye.y, eye.z], touch ? 22 : 12, 6, 5, (row) => this.hiddenByWood(row));
  }

  /**
   * True when the stem or a branch lies between the eye and the slot's ornament: the cylinder model of
   * the stem, then a ray against the LOD0 woody mesh itself. The last 6 cm before the ornament are
   * ignored, since every ornament hangs from (and touches) its own branch.
   */
  hiddenByWood(row: readonly number[]) {
    const eye = this.camera.position;
    if (hiddenByTrunk([eye.x, eye.y, eye.z], row)) return true;
    const wood = this.wood;
    if (!wood) return false;
    const to = new THREE.Vector3(row[3], row[4], row[5]).sub(eye), len = to.length();
    if (len < 0.1) return false;
    this.woodRay.set(eye, to.divideScalar(len));
    this.woodRay.near = 0; this.woodRay.far = len - 0.06;
    wood.updateMatrixWorld();
    const hits: THREE.Intersection[] = [];
    THREE.Mesh.prototype.raycast.call(wood, this.woodRay, hits);
    return hits.length > 0;
  }

  /** `level` is accepted for checks and ignored: picking never depends on the drawn LOD. */
  pickRay(ray: THREE.Ray, _level?: number): { slot: number; sold: boolean } | null {
    if (!this.slots) return null;
    const sold = new Set(this.soldSlots);
    const candidates: number[] = this.pickEmpty ? this.freeSlots : this.soldSlots;
    const slot = pickSlot([ray.origin.x, ray.origin.y, ray.origin.z], [ray.direction.x, ray.direction.y, ray.direction.z], this.slots.slots, candidates);
    return slot == null ? null : { slot, sold: sold.has(slot) };
  }

  stats(): SceneStats {
    return { drawCalls: this.renderer.info.render.calls, triangles: this.renderer.info.render.triangles, lod: this.treeLod.getCurrentLevel() };
  }

  /** Frog feet heights (for the grounding check). */
  frogFeet() { return this.frogs.feet(); }

  /** Frog detail level per character (0 = full rig, 1 = light frog), for checks. */
  frogLevels() { return this.frogs.levels(); }

  private motionChanged = () => {
    this.reducedMotion = this.motionQuery.matches;
    this.controls.enableDamping = !this.reducedMotion;
    if (this.reducedMotion) { this.controls.autoRotate = false; this.fly = null; this.frogs.update(2.5, this.camera, true); }
    this.last = performance.now();
    this.invalidate();
  };

  /** Pause rendering while the tab is hidden. */
  setRunning(on: boolean) {
    if (this.disposed || on === this.running) return;
    this.running = on;
    if (on) { this.last = performance.now(); this.invalidate(); this.loop(); } else cancelAnimationFrame(this.frame);
  }

  /** Warm fairy lights wound round the canopy in three garlands; they twinkle unless motion is reduced. */
  private addFairyLights() {
    const n = 480, geo = new THREE.SphereGeometry(0.025, 6, 4);
    const im = new THREE.InstancedMesh(geo, new THREE.MeshBasicMaterial({ color: 0xffffff }), n), m = new THREE.Matrix4();
    const warm = [0xffc469, 0xffd98c, 0xffb04a, 0xfff0c8];
    for (let i = 0; i < n; i++) {
      const g = i % 3, t = Math.floor(i / 3) / (n / 3), y = 0.9 + t * 9.4, r = (1 - t) * 2.5 + 0.16, a = t * Math.PI * 2 * 8 + g * 2.1;
      m.makeTranslation(Math.cos(a) * r, y, Math.sin(a) * r); im.setMatrixAt(i, m);
      const c = new THREE.Color(warm[i % warm.length]).multiplyScalar(1.9); this.fairyBase.push(c); im.setColorAt(i, c);
    }
    im.raycast = () => {};
    this.fairy = im;
    this.scene.add(im);
  }

  private addTopper() {
    const geo = new THREE.ExtrudeGeometry(starShape(0.42, 0.18), { depth: 0.1, bevelEnabled: true, bevelSize: 0.03, bevelThickness: 0.03, bevelSegments: 2 }).center();
    const star = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0xffcf5a, metalness: 1, roughness: 0.2, emissive: 0xffa21a, emissiveIntensity: 0.36 }));
    star.position.set(0, 11.05, 0);
    const starGlow = new THREE.PointLight(0xffc04a, 2, 5, 2); starGlow.position.set(0, 11, 0.6); this.scene.add(starGlow);
    const cv = document.createElement("canvas"); cv.width = 256; cv.height = 128;
    const ctx = cv.getContext("2d")!;
    ctx.fillStyle = "#1a1203"; ctx.font = "700 84px system-ui, sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText("IMD", 128, 68);
    const label = new THREE.Mesh(new THREE.PlaneGeometry(0.34, 0.17), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(cv), transparent: true }));
    label.position.set(0, 11.03, 0.1);
    const back = label.clone(); back.rotation.y = Math.PI; back.position.z = -0.1;
    this.scene.add(star, label, back);
  }

  private makeSnow() {
    const n = 1200, pos = new Float32Array(n * 3);
    let s = 7;
    const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < n; i++) { pos[i * 3] = (rnd() - 0.5) * 44; pos[i * 3 + 1] = rnd() * 18; pos[i * 3 + 2] = (rnd() - 0.5) * 44; }
    const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    const p = new THREE.Points(g, new THREE.PointsMaterial({ color: 0xffffff, size: 0.04, transparent: true, opacity: 0.65, depthWrite: false }));
    p.raycast = () => {};
    return p;
  }

  private resize = () => {
    const w = this.canvas.clientWidth || innerWidth, h = this.canvas.clientHeight || innerHeight;
    this.renderer.setSize(w, h, false);
    this.composer.setSize(w, h);
    this.bloom.resolution.set(w / 2, h / 2);
    this.camera.aspect = w / h;
    // Frame the tree in the shallower phone stage without moving behind the distant scenery.
    this.camera.fov = w <= 760 ? 72 : 40;
    for (const m of this.needleMaterials) m.alphaTest = this.needleAlphaTest();
    this.applyTreeLodDistance();
    this.camera.updateProjectionMatrix();
    this.applyViewOffset();
  };

  private last = performance.now();
  private loop = () => {
    if (!this.running) return;
    this.frame = requestAnimationFrame(this.loop);
    if (this.reducedMotion && !this.needsRender) return;
    const now = performance.now(), elapsed = (now - this.last) / 1000, dt = Math.min(0.05, elapsed);
    this.last = now;
    if (!this.reducedMotion) {
      this.clock += dt;
      const p = this.snow.geometry.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < p.count; i++) { let y = p.getY(i) - dt * 0.6; if (y < 0) y += 18; p.setY(i, y); }
      p.needsUpdate = true;
      if (this.preview) this.preview.rotation.y += dt * 1.2;
      this.frogs.update(this.clock, this.camera);
      if (this.fairy && this.frame % 3 === 0) {
        const c = new THREE.Color();
        for (let i = 0; i < this.fairyBase.length; i++) { const k = 0.75 + 0.25 * Math.sin(this.clock * 2.2 + i * 1.7); this.fairy.setColorAt(i, c.copy(this.fairyBase[i]).multiplyScalar(k)); }
        this.fairy.instanceColor!.needsUpdate = true;
      }
    } else this.frogs.update(2.5, this.camera, true);
    if (this.fly) {
      this.fly.t = Math.min(1, this.fly.t + elapsed / 0.7);
      const k = this.fly.t * this.fly.t * (3 - 2 * this.fly.t);
      this.camera.position.lerpVectors(this.fly.from, this.fly.to, k);
      this.controls.target.lerpVectors(this.fly.tFrom, this.fly.tTo, k);
      if (this.fly.t >= 1) this.fly = null;
    }
    this.controls.update();
    this.treeLod.update(this.camera);
    const lvl = this.ornamentLod.getCurrentLevel();
    this.ornamentLod.update(this.camera);
    if (lvl !== this.ornamentLod.getCurrentLevel()) this.onRendered(this.renderedOrnaments());
    this.renderer.info.reset();
    this.renderer.info.autoReset = false;
    this.composer.render();
    this.needsRender = false;
  };

  /** The browser probe receives snapshots and read methods, without scene or WebGL mutation APIs. */
  diagnostics() {
    const scene = this;
    const gl = this.renderer.getContext();
    const context = Object.freeze({
      getExtension: (name: string) => {
        if (name !== "WEBGL_debug_renderer_info") return null;
        const extension = gl.getExtension(name);
        return extension ? Object.freeze({ UNMASKED_RENDERER_WEBGL: extension.UNMASKED_RENDERER_WEBGL }) : null;
      },
      getParameter: (name: number) => gl.getParameter(name),
      isContextLost: () => gl.isContextLost(),
    });
    let slotRows: readonly (readonly number[])[] | null = null;
    return Object.freeze({
      renderer: Object.freeze({ getContext: () => context }),
      get controls() {
        return Object.freeze({
          autoRotate: scene.controls.autoRotate,
          target: scene.controls.target.clone(),
          getAzimuthalAngle: () => scene.controls.getAzimuthalAngle(),
        });
      },
      get camera() { return Object.freeze({ position: scene.camera.position.clone() }); },
      get treeLod() {
        return { levels: scene.treeLod.levels.map(({ object }) => ({
          object: { traverse: (visit: (mesh: unknown) => void) => {
            object.traverse((node) => {
              const mesh = node as THREE.Mesh;
              if (!mesh.isMesh) return;
              const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
              visit({ isMesh: true, material: materials.map((material) => {
                const image = (material as THREE.MeshStandardMaterial).map?.image as { width: number; height: number } | undefined;
                return image ? { map: { image: { width: image.width, height: image.height } } } : {};
              }) });
            });
          } },
        })) };
      },
      get slots() {
        if (!scene.slots) return null;
        slotRows ??= Object.freeze(scene.slots.slots.map((row) => Object.freeze([...row])));
        return Object.freeze({ slots: slotRows });
      },
      get soldSlots() { return [...scene.soldSlots]; },
      get pickEmpty() { return scene.pickEmpty; },
      get highlight() { return { visible: scene.highlight.visible }; },
      stats: () => scene.stats(),
      ornamentCounts: () => scene.ornamentCounts(),
      project: (x: number, y: number, z: number) => scene.project(x, y, z),
      frogFeet: () => scene.frogFeet(),
      frogLevels: () => scene.frogLevels(),
      get reducedMotion() { return scene.reducedMotion; },
      pickScreenAt: (x: number, y: number, touch = false) => scene.pickScreenAt(x, y, touch),
      previewInfo: () => scene.previewInfo(),
      hiddenByWood: (slot: number) => (scene.slots ? scene.hiddenByWood(scene.slots.slots[slot]) : null),
    });
  }

  /** True when the canvas, not a panel or button drawn over it, is the topmost element at the point. */
  private canvasOnTop(x: number, y: number) {
    const top = document.elementFromPoint(x, y);
    return top === this.canvas;
  }

  private pointerDown = (e: PointerEvent) => {
    if (!e.isPrimary || !this.canvasOnTop(e.clientX, e.clientY)) { this.down = null; return; }
    this.down = { x: e.clientX, y: e.clientY, id: e.pointerId, touch: e.pointerType !== "mouse" };
    this.controls.autoRotate = false;
    this.fly = null;
  };

  private pointerUp = (e: PointerEvent) => {
    const d = this.down; this.down = null;
    if (!d || e.pointerId !== d.id || !this.canvasOnTop(e.clientX, e.clientY)) return;
    if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < (d.touch ? 10 : 6)) this.pickAt(e.clientX, e.clientY, d.touch);
  };

  private pointerCancel = () => { this.down = null; };

  private disposeMeshes(root: THREE.Object3D) {
    const geometries = new Set<THREE.BufferGeometry>();
    const materials = new Set<THREE.Material>();
    const textures = new Set<THREE.Texture>();
    const images = new Set<ImageBitmap>();
    root.traverse((node) => {
      const mesh = node as THREE.Mesh;
      if (mesh.geometry) geometries.add(mesh.geometry);
      if ((node as THREE.InstancedMesh).isInstancedMesh) (node as THREE.InstancedMesh).dispose();
      for (const material of [mesh.material].flat()) if (material) materials.add(material);
    });
    for (const material of materials) {
      for (const value of Object.values(material)) if (value?.isTexture) textures.add(value);
      material.dispose();
    }
    for (const texture of textures) {
      if (typeof ImageBitmap !== "undefined" && texture.image instanceof ImageBitmap) images.add(texture.image);
      texture.dispose();
    }
    for (const image of images) image.close();
    for (const geometry of geometries) geometry.dispose();
  }

  dispose() {
    this.disposed = true;
    this.running = false;
    cancelAnimationFrame(this.frame);
    removeEventListener("resize", this.resize);
    this.canvas.removeEventListener("pointerdown", this.pointerDown);
    this.canvas.removeEventListener("pointerup", this.pointerUp);
    this.canvas.removeEventListener("pointercancel", this.pointerCancel);
    this.motionQuery.removeEventListener("change", this.motionChanged);
    this.controls.removeEventListener("change", this.invalidate);
    this.controls.dispose();
    this.disposeMeshes(this.scene);
    this.environmentTarget.dispose();
    for (const pass of this.composer.passes) pass.dispose();
    this.composer.dispose();
    this.renderer.dispose();
  }
}
