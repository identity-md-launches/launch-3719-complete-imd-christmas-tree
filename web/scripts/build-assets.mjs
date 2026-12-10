// Verify the committed child release assets. Slot v1 remains an immutable input.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";

const root = new URL("../public/", import.meta.url);
const pinned = {
  "models/balsam-fir-lod0.bin": "c73377b75e6085f156b3dd8f06c09e1a2486d9413c4d441b788812f790ec9eb2",
  "models/balsam-fir-lod0.gltf": "87b69d784e3433b06b43dc5a8906ace017c698ad9fd1b64d494cd349be95fec5",
  "models/balsam-fir-lod1.bin": "c060e7b448a7a2968ada4d64b72fc883e973918c1849dda37b6a59b09ba94884",
  "models/balsam-fir-lod1.gltf": "091c8e61c449069c3140049cc2470a9885a3aee1d7e6c35c690b9e4c85b7d143",
  "models/fir-bark-normal.webp": "cae60ff4c63e739fb3c8b8b518a002a8b9450af6d43ace1640ef810014406da0",
  "models/fir-bark.webp": "c76a48c6ac31daec9f9c97852bb74aa96a7214c556834fca8da48d620b45ef9a",
  "models/fir-needles.webp": "f346948f3ac1791bde840ed06fb4a681ff25a02c29fb676a16ae4b664a76c3b3",
  "slots/slots-v1.json": "e8b16598b7864600bfb8335ce697cf065409d7954572bcf8b4aa48b835aadec7",
};

export function verifyReleaseAssets(directory = root) {
  const expected = Object.keys(pinned).filter((p) => p.startsWith("models/")).map((p) => p.slice("models/".length)).sort();
  const actual = readdirSync(new URL("models/", directory)).sort();
  if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error("Unexpected or missing release model files");
  for (const [path, hash] of Object.entries(pinned)) {
    const actualHash = createHash("sha256").update(readFileSync(new URL(path, directory))).digest("hex");
    if (actualHash !== hash) throw new Error(`${path} does not match the pinned release digest`);
  }
}

verifyReleaseAssets();
console.log(`Verified ${Object.keys(pinned).length} immutable release assets`);
