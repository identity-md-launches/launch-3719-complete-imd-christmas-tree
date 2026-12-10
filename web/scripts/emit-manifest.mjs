// Run after `vite build`: hashes every exported file in dist (except the manifest itself) and
// writes dist/imd-deployment.json, the app's runtime deployment configuration.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { verifyReleaseAssets } from "./build-assets.mjs";
import { buildManifest } from "./deployment.mjs";

const dist = fileURLToPath(new URL("../dist", import.meta.url));
verifyReleaseAssets(new URL("../dist/", import.meta.url));
const MAX_ASSETS = 128, MAX_FILE = 8 * 1024 * 1024, MAX_TOTAL = 24 * 1024 * 1024;
const walk = (d) => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : [p]; });
const files = walk(dist).map((p) => relative(dist, p).split(sep).join("/")).filter((p) => p !== "imd-deployment.json").sort();
let total = 0;
const assets = files.map((path) => {
  const bytes = readFileSync(join(dist, path));
  if (bytes.length > MAX_FILE) throw new Error(`${path} is over 8 MiB`);
  total += bytes.length;
  return { path, sha256: createHash("sha256").update(bytes).digest("hex") };
});
if (!files.includes("index.html")) throw new Error("dist/index.html missing");
if (assets.length > MAX_ASSETS) throw new Error(`${assets.length} assets, limit ${MAX_ASSETS}`);
if (total > MAX_TOTAL) throw new Error(`export is ${total} bytes, budget ${MAX_TOTAL}`);
const manifest = buildManifest(assets);
for (const c of manifest.contracts) if (!files.includes(c.abiPath)) throw new Error(`${c.abiPath} not exported`);
writeFileSync(join(dist, "imd-deployment.json"), JSON.stringify(manifest, null, 2) + "\n");
console.log(`imd-deployment.json: ${assets.length} assets, ${total} bytes`);
