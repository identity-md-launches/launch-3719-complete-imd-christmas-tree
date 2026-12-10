// Marks for rows wagmi carries no icon for. Coinbase mark as RainbowKit ships it; the other
// "Open in" rows use a neutral wallet glyph because their official files are not vendored here.
const glyph = (bg: string) => `<svg width="28" height="28" viewBox="0 0 28 28" fill="none" xmlns="http://www.w3.org/2000/svg"><rect width="28" height="28" rx="6" fill="${bg}"/><path d="M7 10.5A2.5 2.5 0 0 1 9.5 8H19a2 2 0 0 1 2 2v1H9.5a.5.5 0 0 0 0 1H21v6a2 2 0 0 1-2 2H9.5A2.5 2.5 0 0 1 7 17.5v-7Z" fill="white"/><circle cx="18" cy="15.5" r="1.3" fill="${bg}"/></svg>`;
export const WALLET_ICONS: Record<string, string> = {
  coinbaseWalletSDK: `<svg width="28" height="28" viewBox="0 0 28 28" fill="none" xmlns="http://www.w3.org/2000/svg"><rect width="28" height="28" fill="#2C5FF6"/><path fill-rule="evenodd" clip-rule="evenodd" d="M14 23.8C19.4124 23.8 23.8 19.4124 23.8 14C23.8 8.58761 19.4124 4.2 14 4.2C8.58761 4.2 4.2 8.58761 4.2 14C4.2 19.4124 8.58761 23.8 14 23.8ZM11.55 10.8C11.1358 10.8 10.8 11.1358 10.8 11.55V16.45C10.8 16.8642 11.1358 17.2 11.55 17.2H16.45C16.8642 17.2 17.2 16.8642 17.2 16.45V11.55C17.2 11.1358 16.8642 10.8 16.45 10.8H11.55Z" fill="white"/></svg>`,
  coinbase: "",
  metamask: glyph("#F6851B"),
  rabby: glyph("#7084FF"),
  phantom: glyph("#AB9FF2"),
  injected: glyph("#0F6B47"),
};
WALLET_ICONS.coinbase = WALLET_ICONS.coinbaseWalletSDK;
