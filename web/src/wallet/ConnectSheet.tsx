import { useEffect, useRef, useState } from "react";
import { useAccount, useConnect, useDisconnect, type Connector } from "wagmi";
import { WALLET_ICONS } from "./wallet-icons";
import { OPEN_IN, hasLegacyProvider, isPhoneBrowser } from "./open-in";
import { short } from "../lib";
import { explainError } from "../lib";

const iconSrc = (svg?: string) => (svg ? `data:image/svg+xml;utf8,${encodeURIComponent(svg)}` : undefined);

/** The one connect control and its sheet. */
export function ConnectSheet({ wrongChain, chainName, onSwitch, switching }: { wrongChain: boolean; chainName: string; onSwitch: () => void; switching: boolean }) {
  const phone = isPhoneBrowser();
  const { address, isConnected } = useAccount();
  const { connectors, connect, isPending, variables, error, reset } = useConnect();
  const { disconnect } = useDisconnect();
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const sheet = useRef<HTMLDialogElement>(null);
  const close = () => { setOpen(false); reset(); };
  // A native modal dialog: drawn in the top layer above the header and the panel, the rest of the
  // page is inert while it is open (Tab stays inside), Escape closes it, focus returns to Connect.
  useEffect(() => {
    const d = sheet.current;
    if (!d) return;
    if (open && !d.open) { d.showModal(); d.querySelector<HTMLElement>(".row")?.focus(); }
    if (!open && d.open) { d.close(); opener.current?.focus(); }
  }, [open]);
  useEffect(() => { if (isConnected) setOpen(false); }, [isConnected]);

  // Wallets that announced themselves by EIP-6963 are always listed, on phones too (a provider can
  // announce without setting window.ethereum). The generic "Browser wallet" row appears only when a
  // legacy window.ethereum exists (or, off phones, as the hint to install one) and no named row
  // already represents it. Phones with no usable provider get the open-in-wallet links instead.
  const legacy = hasLegacyProvider();
  const named = connectors.some((c) => c.type === "injected" && c.id !== "injected");
  const listed = [...connectors.filter((c) => c.type === "injected"), ...connectors.filter((c) => c.type !== "injected")]
    .filter((c) => !(c.id === "injected" && (named || (phone && !legacy))));
  const deepLinks = phone && !legacy && !named;
  const label = (c: Connector) => (c.id === "injected" ? "Browser wallet" : c.id === "coinbaseWalletSDK" && phone ? "Coinbase Smart Wallet" : c.name);
  const icon = (c: Connector) => c.icon ?? iconSrc(WALLET_ICONS[c.id]);

  if (isConnected && address) {
    if (wrongChain) return <button className="btn btn-primary" onClick={onSwitch} disabled={switching}>{switching ? "Check your wallet…" : `Switch to ${chainName}`}</button>;
    return <button className="btn" onClick={() => disconnect()} title={address}><span className="mono">{short(address)}</span> · Disconnect</button>;
  }
  return (
    <>
      <button ref={opener} className="btn btn-primary" onClick={() => setOpen(true)}>Connect</button>
      <dialog ref={sheet} className="sheet" aria-labelledby="connect-title"
        onCancel={(e) => { e.preventDefault(); close(); }}
        onClick={(e) => { if (e.target === e.currentTarget) close(); /* backdrop */ }}
        onKeyDown={(e) => {
          // keep Tab cycling inside the dialog instead of leaving to the browser UI
          if (e.key !== "Tab") return;
          const f = [...e.currentTarget.querySelectorAll<HTMLElement>("button:not(:disabled), a[href]")];
          if (!f.length) return;
          const i = f.indexOf(document.activeElement as HTMLElement);
          if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus(); }
          else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); }
        }}>
        {open && (
          <div className="sheet-body">
            <div className="sheet-head"><h2 id="connect-title">Connect a wallet</h2><button className="x" aria-label="Close" onClick={close}>×</button></div>
            {deepLinks && OPEN_IN.map((w) => (
              <a key={w.id} className="row" href={w.href(location.href)}>
                <span className="ic"><img width={28} height={28} src={iconSrc(WALLET_ICONS[w.id])} alt="" /></span>
                <span>Open in {w.name}</span>
              </a>
            ))}
            {listed.map((c) => (
              <button key={c.uid} className="row" onClick={() => connect({ connector: c })} disabled={isPending}>
                <span className="ic">{icon(c) ? <img width={28} height={28} src={icon(c)} alt="" /> : null}</span>
                <span>{label(c)}{isPending && variables?.connector === c ? " · opening…" : ""}</span>
              </button>
            ))}
            {error && <p className="note" role="status">{explainError(error)}</p>}
          </div>
        )}
      </dialog>
    </>
  );
}
