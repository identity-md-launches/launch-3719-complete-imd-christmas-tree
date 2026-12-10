// Wallet connectors per the network's wallet-connectors reference: EIP-6963 browser wallets,
// "open in wallet browser" links on phones, and Coinbase Smart Wallet. No relay, no project ID.
import { createConfig, http, fallback } from "wagmi";
import { coinbaseWallet, injected } from "wagmi/connectors";
import { SITE_NAME, type Runtime } from "../config";

export const walletConnectProjectId = ""; // only when a brief supplies one; this one does not

export function makeWagmiConfig(rt: Runtime, walletEnabled = true) {
  return createConfig({
    chains: [rt.chain],
    multiInjectedProviderDiscovery: walletEnabled,
    connectors: walletEnabled ? [injected(), coinbaseWallet({ appName: SITE_NAME })] : [],
    transports: { [rt.chain.id]: fallback(rt.rpcUrls.map((u) => http(u))) },
  });
}
