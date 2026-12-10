// Copy the verified web/dist export to the repository-root dist/, the committed static export
// that IMD hosting pins. Run last in `npm run build`, after imd-deployment.json is written.
import { cpSync, existsSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";

const from = fileURLToPath(new URL("../dist/", import.meta.url));
const to = fileURLToPath(new URL("../../dist/", import.meta.url));
if (!existsSync(`${from}imd-deployment.json`)) throw new Error("web/dist is incomplete: run vite build and emit-manifest first");
rmSync(to, { recursive: true, force: true });
cpSync(from, to, { recursive: true });
console.log("Copied web/dist to the repository-root dist/");
