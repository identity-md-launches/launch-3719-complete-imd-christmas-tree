import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { WagmiProvider } from "wagmi";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { loadRuntime, type Runtime } from "./config";
import { makeWagmiConfig } from "./wallet/wagmi";
import { App, fixtureCount } from "./App";
import { Guide } from "./ui/Guide";
import "./styles.css";

const root = createRoot(document.getElementById("root")!);
const queryClient = new QueryClient();
const isGuide = () => /^#guide\b/.test(location.hash) || /^#g-/.test(location.hash);

/**
 * Hash routing: #guide is the public How it works page. It renders from static text alone, so it
 * works without a wallet, an RPC or even the deployment manifest. Everything else is the tree.
 */
function Root() {
  const [guide, setGuide] = useState(isGuide);
  const [rt, setRt] = useState<Runtime | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    const on = () => setGuide(isGuide());
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);
  useEffect(() => {
    if (guide || rt) return;
    loadRuntime().then(setRt).catch((e: Error) => setErr(e.message));
  }, [guide, rt]);
  useEffect(() => {
    document.title = guide ? "How it works · IMD Christmas Tree" : "IMD Christmas Tree: hang an ornament with a wish";
    if (guide) scrollTo(0, 0);
  }, [guide]);
  const toGuide = () => { location.hash = "guide"; };
  const toTree = () => { history.pushState(null, "", location.pathname + location.search); setGuide(false); };
  if (guide) return <Guide onBack={toTree} />;
  if (err) return <main className="fatal"><h1>IMD Christmas Tree</h1><p role="alert">The deployment configuration did not load: {err}</p><p><a href="#guide">Read how it works</a></p></main>;
  if (!rt) return <p className="boot">Loading the IMD Christmas Tree…</p>;
  return (
    <WagmiProvider config={makeWagmiConfig(rt, fixtureCount == null)}>
      <QueryClientProvider client={queryClient}>
        <App rt={rt} onGuide={toGuide} />
      </QueryClientProvider>
    </WagmiProvider>
  );
}

root.render(<StrictMode><Root /></StrictMode>);
