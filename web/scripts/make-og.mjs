// Draws public/og.png (1200x630), the link-preview card, with no dependencies: a lit fir with
// ornaments, the IMD star, the courtyard ring with two frog faces, and a pixel-font title.
// Run: node scripts/make-og.mjs   (then npm run build copies it into the export)
import { writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";

const W = 1200, H = 630, px = new Uint8Array(W * H * 3);
const hex = (h) => [(h >> 16) & 255, (h >> 8) & 255, h & 255];
const set = (x, y, c, a = 1) => {
  if (x < 0 || y < 0 || x >= W || y >= H) return;
  const i = (y * W + x) * 3;
  for (let k = 0; k < 3; k++) px[i + k] = Math.round(px[i + k] * (1 - a) + c[k] * a);
};
// night sky: emerald to near black
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  const t = y / H, g = Math.hypot((x - 820) / W, (y - 260) / H);
  set(x, y, [4 + 10 * (1 - t), 22 + 30 * Math.max(0, 0.6 - g), 17 + 12 * (1 - t)]);
}
const disc = (cx, cy, r, c, a = 1) => { for (let y = Math.floor(cy - r); y <= cy + r; y++) for (let x = Math.floor(cx - r); x <= cx + r; x++) { const d = Math.hypot(x - cx, y - cy); if (d <= r) set(x, y, c, a * Math.min(1, r - d + 0.5)); } };
const ellipse = (cx, cy, rx, ry, c, a = 1) => { for (let y = Math.floor(cy - ry); y <= cy + ry; y++) for (let x = Math.floor(cx - rx); x <= cx + rx; x++) if (((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1) set(x, y, c, a); };
const rect = (x0, y0, w, h, c, a = 1) => { for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) set(x, y, c, a); };
// glow behind the tree
for (let r = 260; r > 0; r -= 4) disc(820, 300, r, hex(0xffc469), 0.012);
// snow
let s = 11; const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
for (let i = 0; i < 260; i++) disc(rnd() * W, rnd() * H * 0.8, rnd() * 1.6 + 0.4, [255, 255, 255], 0.5);
// courtyard: paving ring, lanterns, benches
ellipse(820, 560, 360, 70, hex(0x2d3a33)); ellipse(820, 560, 300, 55, hex(0x3b4a41)); ellipse(820, 560, 150, 28, hex(0x26332c));
for (const lx of [500, 1140]) { rect(lx - 3, 440, 6, 110, hex(0x1a1f1c)); disc(lx, 440, 14, hex(0xffc469)); for (let r = 50; r > 0; r -= 5) disc(lx, 440, r, hex(0xffc469), 0.03); }
// fir: stacked tiers of needles
const tiers = 9, top = 70, base = 540;
for (let i = 0; i < tiers; i++) {
  const y0 = top + (i * (base - top)) / tiers * 0.95, y1 = y0 + (base - top) / tiers * 1.5, half = 30 + i * 24;
  for (let y = Math.floor(y0); y < y1; y++) {
    const w = ((y - y0) / (y1 - y0)) * half;
    for (let x = Math.floor(820 - w); x <= 820 + w; x++) {
      const n = Math.sin(x * 0.9 + y * 1.3) * 0.5 + 0.5;
      set(x, y, [16 + 30 * n, 70 + 50 * n - i * 2, 34 + 20 * n]);
    }
  }
}
rect(808, 520, 24, 30, hex(0x5a3a22));
// garland of warm lights and ornaments in the buyer palette
for (let i = 0; i < 160; i++) { const t = i / 160, y = 110 + t * 410, w = (30 + t * 200) * Math.sin(t * Math.PI * 14); disc(820 + w, y, 2.6, hex(0xffd98c)); }
const palette = [0xc8102e, 0xe9b949, 0xf5f1e6, 0x1f5fbf, 0x7b2cbf, 0x9fd3ff, 0x4f9b3a];
for (let i = 0; i < 46; i++) { const t = 0.12 + rnd() * 0.86, y = top + t * (base - top - 20), w = (20 + t * 210) * (rnd() * 1.6 - 0.8); disc(820 + w, y, 6 + rnd() * 4, hex(palette[i % 7])); disc(820 + w - 2, y - 2, 2, [255, 255, 255], 0.6); }
// gift boxes with ribbons
for (const [gx, gc] of [[700, 0xc8102e], [930, 0x1f8a5f], [760, 0x1f5fbf]]) { rect(gx, 520, 44, 36, hex(gc)); rect(gx + 19, 520, 6, 36, hex(0xe9b949)); rect(gx, 535, 44, 6, hex(0xe9b949)); }
// the IMD star
const star = (cx, cy, R, r, c) => {
  for (let y = cy - R; y <= cy + R; y++) for (let x = cx - R; x <= cx + R; x++) {
    const a = Math.atan2(x - cx, -(y - cy)), d = Math.hypot(x - cx, y - cy), k = ((a / (Math.PI * 2 / 5)) % 1 + 1) % 1;
    if (d <= r + (R - r) * Math.abs(1 - 2 * k) ** 1.6) set(x, y, c);
  }
};
for (let r = 70; r > 0; r -= 5) disc(820, 66, r, hex(0xffc04a), 0.04);
star(820, 66, 38, 16, hex(0xffcf5a));
// frog faces in the courtyard
const frog = (cx, cy, k) => { ellipse(cx, cy, 34 * k, 24 * k, hex(0x4f9b3a)); for (const sx of [-1, 1]) { disc(cx + sx * 15 * k, cy - 16 * k, 11 * k, hex(0xf7f4ea)); disc(cx + sx * 14 * k, cy - 14 * k, 4.5 * k, hex(0x101410)); ellipse(cx + sx * 15 * k, cy - 22 * k, 12 * k, 6 * k, hex(0x4f9b3a)); } ellipse(cx, cy + 8 * k, 22 * k, 4 * k, hex(0x8a3a2c)); };
frog(560, 560, 1.1); frog(1080, 575, 1);
// title: 5x7 pixel font
const F = { I: ["11111", "00100", "00100", "00100", "00100", "00100", "11111"], M: ["10001", "11011", "10101", "10101", "10001", "10001", "10001"], D: ["11110", "10001", "10001", "10001", "10001", "10001", "11110"],
  C: ["01111", "10000", "10000", "10000", "10000", "10000", "01111"], H: ["10001", "10001", "10001", "11111", "10001", "10001", "10001"], R: ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
  S: ["01111", "10000", "10000", "01110", "00001", "00001", "11110"], T: ["11111", "00100", "00100", "00100", "00100", "00100", "00100"], A: ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
  E: ["11111", "10000", "10000", "11110", "10000", "10000", "11111"], N: ["10001", "11001", "10101", "10011", "10001", "10001", "10001"], G: ["01111", "10000", "10000", "10011", "10001", "10001", "01111"],
  W: ["10001", "10001", "10001", "10101", "10101", "11011", "10001"], O: ["01110", "10001", "10001", "10001", "10001", "10001", "01110"], P: ["11110", "10001", "10001", "11110", "10000", "10000", "10000"],
  K: ["10001", "10010", "10100", "11000", "10100", "10010", "10001"], L: ["10000", "10000", "10000", "10000", "10000", "10000", "11111"], " ": ["00000", "00000", "00000", "00000", "00000", "00000", "00000"], ".": ["00000", "00000", "00000", "00000", "00000", "01100", "01100"], ",": ["00000", "00000", "00000", "00000", "00110", "00100", "01000"] };
const text = (str, x0, y0, k, c) => { let x = x0; for (const ch of str) { const g = F[ch] ?? F[" "]; g.forEach((row, ry) => [...row].forEach((b, rx) => { if (b === "1") rect(x + rx * k, y0 + ry * k, k, k, c); })); x += 6 * k; } };
text("IMD", 70, 150, 12, hex(0xf2c14e));
text("CHRISTMAS", 70, 250, 8, hex(0xeef3ee));
text("TREE", 70, 320, 8, hex(0xeef3ee));
text("HANG AN ORNAMENT,", 70, 430, 4, hex(0xa9bcb0));
text("MAKE A WISH", 70, 470, 4, hex(0xa9bcb0));
text("CHRISTMASTREE.IMD.SITE", 70, 535, 3, hex(0xf2c14e));
// PNG encode
const crcT = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
const crc = (b) => { let c = -1; for (const v of b) c = crcT[(c ^ v) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
const raw = Buffer.alloc((W * 3 + 1) * H);
for (let y = 0; y < H; y++) { raw[y * (W * 3 + 1)] = 0; Buffer.from(px.buffer, y * W * 3, W * 3).copy(raw, y * (W * 3 + 1) + 1); }
const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 2;
const out = new URL("../public/og.png", import.meta.url);
writeFileSync(out, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]));
console.log("wrote", out.pathname);
