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

export function buildManifest(assets) {
  const { schema, ...release } = JSON.parse(read("deployment/readiness.json"));
  if (schema !== "imd-tree-readiness-v1") throw new Error("deployment/readiness.json has another schema");
  // A build can never claim more than its gates do.
  if (release.ready !== release.gates.every((g) => g.status === "verified")) throw new Error("readiness.ready contradicts its gates");
  if (release.salesAuthorized && !release.ready) throw new Error("Sales cannot be authorised while a readiness gate is open");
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
