// Builds imd-deployment.json from deployment/mainnet.json: the verified Ethereum mainnet V3 address,
// its ABI hash, the public RPCs and the wallet_addEthereumChain parameters. No keys.
import { readFileSync } from "node:fs";
import { keccak256, toHex } from "viem";

const here = new URL("..", import.meta.url);
const read = (p) => readFileSync(new URL(p, here));

/** Canonical ABI hash: keccak256 of compact JSON with object keys sorted, no 0x. */
export function canonicalAbiHash(abi) {
  const sort = (v) => Array.isArray(v) ? v.map(sort) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sort(v[k])])) : v;
  return keccak256(toHex(JSON.stringify(sort(abi)))).slice(2);
}

export const REQUIRED_GATES = JSON.parse(read("src/required-gates.json"));

/** A record that omits, repeats or invents a gate, or claims readiness without evidence and a service, is refused. */
export function checkRelease(record) {
  const { schema, ...release } = record;
  if (schema !== "imd-tree-readiness-v1") throw new Error("deployment/readiness.json has another schema");
  if (!Array.isArray(release.gates)) throw new Error("readiness.gates is not a list");
  const ids = release.gates.map((g) => g?.id);
  const missing = REQUIRED_GATES.filter((id) => !ids.includes(id));
  const extra = ids.filter((id) => !REQUIRED_GATES.includes(id));
  const twice = ids.filter((id, i) => ids.indexOf(id) !== i);
  if (missing.length || extra.length || twice.length) throw new Error(`readiness gates must be exactly ${REQUIRED_GATES.join(", ")} (missing: ${missing.join(", ") || "none"}; unknown: ${extra.join(", ") || "none"}; repeated: ${twice.join(", ") || "none"})`);
  const verified = (g) => g.status === "verified" && typeof g.evidence === "string" && g.evidence.trim() !== "";
  for (const g of release.gates) if (g.status === "verified" && !verified(g)) throw new Error(`gate ${g.id} is verified without evidence`);
  // A build can never claim more than its gates do.
  if (release.ready !== release.gates.every(verified)) throw new Error("readiness.ready contradicts its gates");
  if (release.salesAuthorized && !release.ready) throw new Error("Sales cannot be authorised while a readiness gate is open");
  if (release.ready || release.salesAuthorized) {
    let url = null;
    try { url = new URL(release.serviceUrl); } catch { /* refused below */ }
    if (!url || url.protocol !== "https:" || url.username || url.password) throw new Error("A ready release needs the HTTPS URL of its hosted judging service");
  }
  return release;
}

export function buildManifest(assets, record = JSON.parse(read("deployment/readiness.json"))) {
  const release = checkRelease(record);
  const handoff = JSON.parse(read("deployment/mainnet.json"));
  const contracts = handoff.contracts.map((c) => {
    const abiPath = `abi/${c.name}.json`;
    const abi = JSON.parse(read(`public/${abiPath}`));
    if (!Array.isArray(abi)) throw new Error(`${abiPath} is not a raw ABI array`);
    const h = canonicalAbiHash(abi);
    if (h !== c.abiHash) throw new Error(`${abiPath} hash ${h} differs from deployment ${c.abiHash}`);
    return { name: c.name, address: c.address, abiHash: c.abiHash, abiPath };
  });
  const m = {
    version: 1,
    launchId: handoff.launchId,
    chainId: handoff.chainId,
    sourceCommit: handoff.sourceCommit,
    attestationHash: handoff.attestationHash,
    deployBlock: handoff.deployBlock,
    expectedOwner: handoff.expectedOwner,
    contracts,
    assets,
    network: handoff.network,
    walletAddChain: handoff.walletAddChain,
    release: { releasedAt: release.releasedAt ?? release.checkedAt, ...release },
  };
  if (m.network.chainId !== m.chainId) throw new Error("network chain differs from deployment chain");
  return m;
}
