// The site's single configuration. Deployment values (chain, address, ABI, public RPCs, explorer,
// wallet_addEthereumChain parameters) are NOT written here: they are loaded at runtime from the
// exported imd-deployment.json, which the build generates from the attested handoff. Only
// presentation constants and the bundled asset paths live in this file. No keys, no private RPCs.
import { defineChain, type Abi, type Address, type Chain } from "viem";
import type { ReleaseRecord } from "./release";

export const SITE_NAME = "IMD Christmas Tree";
/** The published address. Referral links and share metadata always use it, whatever gateway served the page. */
export const CANONICAL_URL = "https://christmastree.imd.site/";
export const SITE_DESCRIPTION = "Hang a paid ornament with a wish on a shared 3D fir on Ethereum. Up to ten judged wishes share the gift pool.";

export const DEPLOYMENT_URL = "./imd-deployment.json";
export const SLOT_FILE_URL = "./slots/slots-v1.json";
export const MODEL_LOD_URLS = ["./models/balsam-fir-lod0.gltf", "./models/balsam-fir-lod1.gltf"] as const;
export const NOTICES_URL = "./notices.html";

/** Reads use the block this many blocks behind the head, so a one-block reorg never shows. */
export const CONFIRMATIONS = 2n;
export const PAGE_SIZE = 100n;
export const REFRESH_MS = 24_000;

export const KINDS = [
  { kind: 1, name: "Bauble", eth: "0.001" },
  { kind: 2, name: "Snowflake", eth: "0.002" },
  { kind: 3, name: "Bell", eth: "0.003" },
  { kind: 4, name: "Gift", eth: "0.005" },
  { kind: 5, name: "Pepe", eth: "0.008" },
  { kind: 6, name: "Light string", eth: "0.012" },
  { kind: 7, name: "Star", eth: "0.020" },
] as const;

/** 2027-01-01 00:00:00 UTC: the contract's constant purchase cutoff (exclusive). */
export const DEADLINE = 1798761600n;
/** The judging panel the published protocol intends: 50 independent agents score every paid wish. */
export const INTENDED_JUDGES = 50;

export const MODEL_CREDIT = {
  title: "Balsam Fir",
  author: "vinish.dev",
  url: "https://vinish.dev/free-3d-models/conifers#balsam-fir",
  license: "CC BY 4.0",
  licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
};

export interface NetworkBlock {
  chainId: number;
  name: string;
  testnet: boolean;
  rpcUrls: string[];
  explorer: string;
  nativeCurrency: { name: string; symbol: string; decimals: number };
  faucets?: string[];
  uniswapV4?: Record<string, string>;
}
export interface DeploymentManifest {
  version: 1;
  launchId: string;
  chainId: number;
  sourceCommit: string;
  attestationHash: string;
  deployBlock: number;
  expectedOwner: Address;
  contracts: { name: string; address: Address; abiHash: string; abiPath: string }[];
  assets: { path: string; sha256: string }[];
  network?: NetworkBlock;
  walletAddChain?: Record<string, unknown> & { chainId: string };
  /** Readiness and sales authorisation of this release. Absent means closed. */
  release?: ReleaseRecord;
}
export interface Runtime {
  manifest: DeploymentManifest;
  chain: Chain;
  address: Address;
  abi: Abi;
  explorer: string;
  rpcUrls: string[];
  walletAddChain?: DeploymentManifest["walletAddChain"];
}

export function chainFromNetwork(n: NetworkBlock): Chain {
  return defineChain({
    id: n.chainId,
    name: n.name,
    nativeCurrency: n.nativeCurrency,
    rpcUrls: { default: { http: n.rpcUrls } },
    blockExplorers: { default: { name: "Explorer", url: n.explorer } },
    testnet: n.testnet,
  });
}

/** Load imd-deployment.json and the ABI it names; refuse anything inconsistent. */
export async function loadRuntime(fetcher: typeof fetch = fetch): Promise<Runtime> {
  const res = await fetcher(DEPLOYMENT_URL, { cache: "no-cache" });
  if (!res.ok) throw new Error(`imd-deployment.json could not be loaded (${res.status})`);
  const manifest = (await res.json()) as DeploymentManifest;
  if (manifest.version !== 1) throw new Error("Unsupported deployment manifest version");
  const entry = manifest.contracts.find((c) => c.name === "ImdChristmasTreeV3");
  if (!entry) throw new Error("ImdChristmasTreeV3 is not in the deployment manifest");
  if (!manifest.network) throw new Error("The deployment manifest has no network block");
  if (manifest.network.chainId !== manifest.chainId) throw new Error("Manifest chain and network chain differ");
  if (/^(https?:)?\/\/|\.\./.test(entry.abiPath)) throw new Error("ABI path must be relative");
  const abiRes = await fetcher(`./${entry.abiPath}`);
  if (!abiRes.ok) throw new Error(`ABI ${entry.abiPath} could not be loaded`);
  const abi = (await abiRes.json()) as Abi;
  return {
    manifest,
    chain: chainFromNetwork(manifest.network),
    address: entry.address,
    abi,
    explorer: manifest.network.explorer.replace(/\/$/, ""),
    rpcUrls: manifest.network.rpcUrls,
    walletAddChain: manifest.walletAddChain,
  };
}
