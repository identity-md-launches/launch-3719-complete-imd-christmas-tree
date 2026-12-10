// The seven ornament models (kinds 1-7), each built from simple parts merged into one geometry per
// kind and detail level, so every kind stays one InstancedMesh per LOD. Parts carry an `accent`
// attribute: 0 = takes the buyer's colour (the instance colour), 1 = keeps its own fixed colour
// (gold caps, ribbons, eye whites, the light-string wire). Local +Z faces away from the trunk
// (slot rotY), +Y is up; the hook sits at the top (the slot's contact point is 0.055 above centre).
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

/** Ornament base radius in model units (metres). */
export const S = 0.028;

const GOLD = 0xe9b949, WHITE = 0xf7f4ea, INK = 0x101410, LIP = 0x8a3a2c, WIRE = 0x1d3b25, SILVER = 0xc9ccc4;
/** Pepe's face is always frog green; the buyer's colour goes to his beret and bow tie. */
export const PEPE_GREEN = 0x4f9a3a;

type Part = { g: THREE.BufferGeometry; accent: number | null };
const own = (g: THREE.BufferGeometry): Part => ({ g, accent: null });
const fixed = (g: THREE.BufferGeometry, hex: number): Part => ({ g, accent: hex });

/** Merge parts into one non-indexed geometry with position, normal, color and accent attributes. */
function merge(parts: Part[]): THREE.BufferGeometry {
  const c = new THREE.Color();
  const geos = parts.map(({ g, accent }) => {
    const n = g.index ? g.toNonIndexed() : g.clone();
    for (const k of Object.keys(n.attributes)) if (k !== "position" && k !== "normal") n.deleteAttribute(k);
    if (!n.attributes.normal) n.computeVertexNormals();
    const count = n.attributes.position.count;
    const col = new Float32Array(count * 3), acc = new Float32Array(count);
    c.setHex(accent ?? 0xffffff); // setHex reads sRGB into the linear working space: one conversion
    for (let i = 0; i < count; i++) { col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; acc[i] = accent == null ? 0 : 1; }
    n.setAttribute("color", new THREE.BufferAttribute(col, 3));
    n.setAttribute("accent", new THREE.BufferAttribute(acc, 1));
    g.dispose();
    return n;
  });
  const out = mergeGeometries(geos, false)!;
  for (const g of geos) g.dispose();
  out.computeBoundingSphere();
  return out;
}

const at = (g: THREE.BufferGeometry, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) => {
  g.scale(sx, sy, sz);
  g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz)));
  g.translate(x, y, z);
  return g;
};

function starShape(outer: number, inner: number, points = 5) {
  const s = new THREE.Shape();
  for (let i = 0; i <= points * 2; i++) {
    const r = i % 2 ? inner : outer, a = (i / (points * 2)) * Math.PI * 2 + Math.PI / 2;
    const x = Math.cos(a) * r, y = Math.sin(a) * r;
    if (i === 0) s.moveTo(x, y); else s.lineTo(x, y);
  }
  return s;
}

/** A small gold cap and hook loop on top of an ornament whose top is at `top`. */
const hook = (top: number, q: number): Part[] => [
  fixed(at(new THREE.CylinderGeometry(S * 0.28, S * 0.32, S * 0.3, q), 0, top + S * 0.12, 0), GOLD),
  fixed(at(new THREE.TorusGeometry(S * 0.16, S * 0.05, 4, q), 0, top + S * 0.42, 0), GOLD),
];

/** Build kind 1-7 at a detail level: q is the base radial segment count (near 16-20, far 6-8). */
export function buildKind(kind: number, q: number): THREE.BufferGeometry {
  const lo = q < 10;
  switch (kind) {
    case 1: // Bauble: glossy sphere with a gold cap and hook
      return merge([own(new THREE.SphereGeometry(S, q + 4, Math.max(6, q - 4))), ...(lo ? [] : hook(S, q))]);
    case 2: { // Snowflake: six arms, each with two pairs of barbs, around a hexagonal centre
      const parts: Part[] = [own(new THREE.CylinderGeometry(S * 0.32, S * 0.32, S * 0.16, 6).rotateX(Math.PI / 2))];
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        parts.push(own(at(new THREE.BoxGeometry(S * 0.16, S * 1.25, S * 0.12), Math.sin(a) * S * 0.62, Math.cos(a) * S * 0.62, 0, 0, 0, -a)));
        if (!lo) for (const [d, len] of [[0.55, 0.42], [0.88, 0.3]] as const) for (const side of [-1, 1]) {
          const b = a + side * 0.75, cx = Math.sin(a) * S * d + Math.sin(b) * S * len * 0.5, cy = Math.cos(a) * S * d + Math.cos(b) * S * len * 0.5;
          parts.push(own(at(new THREE.BoxGeometry(S * 0.11, S * len, S * 0.1), cx, cy, 0, 0, 0, -b)));
        }
      }
      if (!lo) parts.push(fixed(at(new THREE.TorusGeometry(S * 0.14, S * 0.04, 4, q), 0, S * 1.35, 0), SILVER));
      return merge(parts);
    }
    case 3: { // Bell: flared lathe body, gold clapper and a crown loop
      const prof = [[0.001, -1], [1.0, -1], [0.98, -0.82], [0.78, -0.55], [0.6, -0.05], [0.55, 0.45], [0.45, 0.8], [0.22, 0.98], [0.001, 1]]
        .map(([x, y]) => new THREE.Vector2(x * S * 1.05, y * S * 1.05));
      return merge([
        own(new THREE.LatheGeometry(prof, q + 4)),
        fixed(at(new THREE.SphereGeometry(S * 0.26, q, Math.max(4, q / 2)), 0, -S * 1.12, 0), GOLD),
        ...(lo ? [] : [fixed(at(new THREE.TorusGeometry(S * 0.2, S * 0.06, 4, q), 0, S * 1.2, 0), GOLD)]),
      ]);
    }
    case 4: { // Gift: a box tied with crossing ribbons and a two-loop bow
      const w = S * 1.5, rb = S * 0.26, e = S * 0.02;
      const parts: Part[] = [
        own(new THREE.BoxGeometry(w, w, w)),
        fixed(new THREE.BoxGeometry(rb, w + e, w + e), GOLD),
        fixed(new THREE.BoxGeometry(w + e, w + e, rb), GOLD),
      ];
      if (!lo) for (const side of [-1, 1]) parts.push(fixed(at(new THREE.TorusGeometry(S * 0.28, S * 0.09, 6, q), side * S * 0.3, w / 2 + S * 0.22, 0, 0, 0, side * 0.9, 1, 0.8, 1), GOLD));
      parts.push(fixed(at(new THREE.SphereGeometry(S * 0.14, 8, 6), 0, w / 2 + S * 0.08, 0), GOLD));
      return merge(parts);
    }
    case 5: { // Pepe: a green frog face (fixed colour) with big round eyes, lids and a wide smile; the buyer's colour
      // goes to the accessories only, a beret on the crown and a bow tie under the chin, at both detail levels
      const HX = 1.25, HY = 0.88, HZ = 0.95; // head ellipsoid radii, in S
      const faceZ = (x: number, y: number) => HZ * Math.sqrt(Math.max(0, 1 - (x / HX) ** 2 - (y / HY) ** 2)); // front surface depth
      const parts: Part[] = [fixed(at(new THREE.SphereGeometry(S, q + 4, Math.max(6, q - 2)), 0, 0, 0, 0, 0, 0, HX, HY, HZ), PEPE_GREEN)];
      // beret: a flattened dome set back on the crown, clear of the eyes
      parts.push(own(at(new THREE.SphereGeometry(S * 0.62, q, Math.max(4, q / 2)), 0, S * 0.8, -S * 0.22, -0.25, 0, 0.12, 1.15, 0.38, 1)));
      // bow tie: two flat wedges pointing at a knot, in front of the chin
      for (const side of [-1, 1]) parts.push(own(at(new THREE.ConeGeometry(S * 0.2, S * 0.42, Math.max(4, q / 2)), side * S * 0.24, -S * 0.86, S * 0.5, 0, 0, side * Math.PI / 2, 1, 1, 0.55)));
      parts.push(own(at(new THREE.SphereGeometry(S * 0.11, Math.max(6, q / 2), 4), 0, -S * 0.86, S * 0.52)));
      for (const side of [-1, 1]) {
        // eyes sit forward of the brow so their whites and pupils face outward, with a lid over the top third only
        const ex = side * S * 0.48, ey = S * 0.42, ez = S * 0.7;
        parts.push(fixed(at(new THREE.SphereGeometry(S * 0.4, q, Math.max(6, q - 4)), ex, ey, ez, 0, 0, 0, 1, 0.95, 0.8), WHITE));
        parts.push(fixed(at(new THREE.SphereGeometry(S * 0.17, Math.max(6, q - 6), 6), ex + side * S * 0.04, ey - S * 0.04, ez + S * 0.27), INK));
        parts.push(fixed(at(new THREE.SphereGeometry(S * 0.44, q, 6, 0, Math.PI * 2, 0, Math.PI * 0.42), ex, ey + S * 0.04, ez - S * 0.04, -0.3, 0, side * 0.1, 1, 0.9, 0.85), PEPE_GREEN));
        if (!lo) parts.push(fixed(at(new THREE.SphereGeometry(S * 0.05, 5, 4), side * S * 0.13, S * 0.02, S * faceZ(0.13, 0.02)), INK)); // nostril
      }
      // lips: a tube that follows the face surface just in front of it, from cheek to cheek
      const smile = new THREE.CatmullRomCurve3(Array.from({ length: 9 }, (_, i) => {
        const u = i / 8 * 2 - 1, x = u * 0.66, y = -0.16 - 0.24 * (1 - u * u);
        return new THREE.Vector3(x * S, y * S, (faceZ(x, y) + 0.06) * S);
      }));
      parts.push(fixed(new THREE.TubeGeometry(smile, lo ? 8 : 20, S * 0.085, lo ? 4 : 6, false), LIP));
      if (!lo) parts.push(...hook(S * 0.86, q));
      return merge(parts);
    }
    case 6: { // Light string: a sagging dark wire with five glowing bulbs in sockets
      const span = S * 3.2, sag = S * 0.7, n = 5;
      const curve = new THREE.CatmullRomCurve3(Array.from({ length: 9 }, (_, i) => {
        const u = i / 8 - 0.5;
        return new THREE.Vector3(u * span, S * 0.9 - sag * (1 - 4 * u * u), 0);
      }));
      const parts: Part[] = [fixed(new THREE.TubeGeometry(curve, lo ? 8 : 24, S * 0.06, lo ? 3 : 5, false), WIRE)];
      for (let i = 0; i < n; i++) {
        const u = (i + 0.5) / n, p = curve.getPointAt(u);
        parts.push(fixed(at(new THREE.CylinderGeometry(S * 0.13, S * 0.13, S * 0.22, Math.max(5, q / 2)), p.x, p.y - S * 0.12, p.z), WIRE));
        parts.push(own(at(new THREE.SphereGeometry(S * 0.22, Math.max(6, q - 4), Math.max(5, q / 2)), p.x, p.y - S * 0.42, p.z, 0, 0, 0, 1, 1.5, 1)));
      }
      return merge(parts);
    }
    default: { // Star: a bevelled five-point star with a gold hook
      const g = new THREE.ExtrudeGeometry(starShape(S * 1.4, S * 0.6), { depth: S * 0.35, bevelEnabled: !lo, bevelSize: S * 0.08, bevelThickness: S * 0.08, bevelSegments: lo ? 0 : 2 }).center();
      return merge([own(g), ...(lo ? [] : hook(S * 1.4, q))]);
    }
  }
}

/** [near, far] geometry for a kind. Preview and confirmed ornaments both use these. */
export function kindGeometries(kind: number): [THREE.BufferGeometry, THREE.BufferGeometry] {
  return [buildKind(kind, 16), buildKind(kind, 7)];
}

/**
 * Material per kind. The colour chunk mixes the instance colour (the buyer's colour) with each part's
 * fixed colour by its accent; light-string bulbs also glow in their own colour.
 */
export function kindMaterial(kind: number, preview = false) {
  const base = { color: 0xffffff, envMapIntensity: 1.4, vertexColors: true };
  const mat = (() => {
    switch (kind) {
      case 2: return new THREE.MeshPhysicalMaterial({ ...base, metalness: 0.1, roughness: 0.2, clearcoat: 1 });
      case 4: return new THREE.MeshStandardMaterial({ ...base, metalness: 0.25, roughness: 0.45 });
      case 5: return new THREE.MeshStandardMaterial({ ...base, metalness: 0.05, roughness: 0.5 });
      case 6: return new THREE.MeshStandardMaterial({ ...base, metalness: 0.1, roughness: 0.35, emissive: 0xffffff, emissiveIntensity: 1.1 });
      case 7: return new THREE.MeshStandardMaterial({ ...base, metalness: 1, roughness: 0.18, emissive: 0x3a2a00, emissiveIntensity: 0.4 });
      default: return new THREE.MeshStandardMaterial({ ...base, metalness: 0.9, roughness: 0.14 });
    }
  })();
  const glow = kind === 6, lift = preview ? 0.25 : 0;
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = "attribute float accent;\nvarying float vAccent;\n" + shader.vertexShader.replace("#include <color_vertex>", `
#if defined( USE_COLOR ) || defined( USE_INSTANCING_COLOR )
  vColor = vec3( 1.0 );
  #ifdef USE_INSTANCING_COLOR
    vColor = instanceColor.xyz;
  #endif
  #ifdef USE_COLOR
    vColor = mix( vColor, color.xyz, accent );
  #endif
#endif
vAccent = accent;`);
    shader.fragmentShader = "varying float vAccent;\n" + shader.fragmentShader.replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
${glow ? "totalEmissiveRadiance *= vColor.rgb * ( 1.0 - vAccent );" : ""}
totalEmissiveRadiance += vColor.rgb * ${lift.toFixed(2)};`);
  };
  mat.customProgramCacheKey = () => `imd-ornament-${kind}-${preview ? 1 : 0}`;
  return mat;
}
