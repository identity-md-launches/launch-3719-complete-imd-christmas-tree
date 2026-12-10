# DESIGN.md: IMD Christmas Tree (V3 mainnet)

Taken from the final source (`web/src/styles.css`, `web/src/App.tsx`, `web/src/ui/*`). The existing site's visual system stays as it was. This release adds the readiness list, the judging request panel, the full-wish summary and a labelled allocation bar, all built from the same tokens.

## Direction

A night courtyard around a lit 3D fir. The WebGL scene fills the whole viewport and every control floats over it on dark green surfaces with gold accents. The tree stays visible: on phones the panel is a collapsible bottom sheet, and it starts closed.

## Color tokens (`:root`)

| Token | Value | Use |
| --- | --- | --- |
| `--bg` | `#041611` | Page and canvas background, theme-color |
| `--surface` | `rgba(6, 20, 14, 0.94)` | Panel, sheet, camera bar, gift strip |
| `--surface-solid` | `#07160f` | Sticky panel heading, opaque because text scrolls under it |
| `--surface-2` | `#0c2218` | Cards, active tab |
| `--line` | `#1f4434` | 1px rings, dividers, sheet handle |
| `--text` | `#eef3ee` | Body text, focus ring |
| `--muted` | `#a9bcb0` | Notes, labels, inactive tabs |
| `--emerald` | `#19a874` | Accent green |
| `--gold` | `#f2c14e` | Primary buttons, links, headings in the panel, winner IDs |
| `--gold-press` | `#d9a933` | Primary pressed |
| `--danger` | `#ff8a80` | Errors |
| ok / warn text | `#9be3bf` / `#ffd28a` | `.note.ok`, `.warn` (status lines, judging pending) |

## Typography

- One family: `system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`. Mono: `ui-monospace, "SF Mono", Menlo, Consolas` at 13px for addresses and hashes, wrapping anywhere.
- Scale: `--fs-s 13px`, `--fs-m 15px` (body, line-height 1.5), `--fs-l 17px`, `--fs-xl 20px`, `--fs-xxl 28px`. The probe measured 3 sizes in repeated use at 390 and 1440.
- Weights: 400 body, 600 labels, tabs and h2/h3, 700 h1 and figures. No all-caps and no letter-spacing.
- `.num` uses `font-variant-numeric: tabular-nums` for prices, ETH amounts and counts.

## Spacing, radius, elevation

- Spacing comes in steps of 4px: 4/6/8 inside controls, 12/16 between groups, 16px page inset on desktop, 12px plus safe-area insets on phones.
- `--radius: 10px` for buttons and cards. 12px for the strip, camera bar and ornament tiles. 16px for the desktop panel, 18px for the top corners of the phone sheet, 999px for tabs.
- The panel's edge is a 1px ring (`0 0 0 1px var(--line)`) plus one soft shadow, never a border as well. The Hang summary is a section divided by a top rule, not a card inside the panel.

## Components

- **Header (`.top`)**: brand (favicon and h1), the Guide link (ghost button) and the single wallet control (`ConnectSheet`): Connect, then the short address with Disconnect, or "Switch to Ethereum" on another chain.
- **Buttons (`.btn`)**: at least 44px tall, 8×16 padding. Hover is lighter (`#123226`), pressed lighter again (`#184130`), disabled at 60% opacity, and `:focus-visible` shows a 2px `--text` ring offset 2px. `.btn-primary` is gold on `#1a1203`.
- **Connect sheet**: a native `<dialog>` with rows for EIP-6963 wallets, Coinbase Wallet, and the "Open in" wallet links on phones. It closes with ×, Escape or the backdrop. No relay and no project ID.
- **Gift strip (`.strip`)**: the mainnet gift pool in ETH, ornaments out of 10,000, the paid wish count and a round pill ("Sales closed: judging pending", "Sales not opened yet", "Sales open", "Purchases off on this site", "Sales ended: judging pending", "Sales ended: no wishes", "Settled"), derived from the contract read. If the read fails it says "Gift pool unavailable" with Retry, never 0. A read older than 75s is marked stale.
- **Panel (`.panel`)**: a sticky opaque heading with ×, then visitor tabs (Hang, Find, Wishes, Refer, Account) and tool tabs (Judging, Rules & data, Export, Guide, plus Owner only for the owner's wallet). Changing tab scrolls the panel to its top. Tabs are 44px pills; the active tab has a gold underline.
- **Hang**: ornament tiles (7 kinds with prices), colour swatches, choosing a branch on the tree, a required 280-byte wish, the referrer line with eligibility, Advanced (slot and referrer), the summary and Buy. The summary shows the whole wish (`.wish-full`, wraps anywhere, never clamped). Buy explains why it is disabled in the line above it.
- **Wishes / Judging lists (`.wish-list`)**: rows separated by `--line`. Each shows its ID, slot, author link and the wish text with `pre-wrap`. Winners get a gold ID and the label "verified winner".
- **Readiness (`.gates`)**: a dated count of verified checks, then a disclosure with every check, open ones first. Each row has its name, Verified / Not verified / Missing in words as well as colour, and what is missing.
- **Request judging (`JudgingService`)**: says no service is hosted while `serviceUrl` is null. Otherwise it goes from request to fee table to "Approve and pay", which asks for two signatures. The pay button disappears once a payment is sent.
- **Allocation bar (`.split`, `.split-key`)**: an unlabelled bar with a 2px gap between parts, and a legend below with each share in full. A 5% slice cannot hold text on a phone.
- **Guide status**: read from the contract when the Guide opens. Values say "Reading…" or "Unavailable", never 0. Dated release notes sit in their own section, marked as static.
- **Status notes**: `.note` (muted, 13px), `.note.err` with `role="alert"` for unavailable reads, and `.note.warn` for the judging-pending phase.
- **Tx card (`.card.tx`)**: walks simulating → confirm in wallet → pending (explorer link) → done (summaries from events) / reverted / cancelled / replaced / error. A pending hash is kept in localStorage and resumed after a reload.

## Responsive behaviour

- **Desktop (>760px)**: the side panel is 400px wide and fixed at the right (top 84px, bottom 16px). It is open by default. The dock (strip and actions) sits bottom-left beside it, and the scene reframes the tree into the space left free.
- **Phones (≤760px)**: the panel starts closed. The first screen is the tree, Connect, the camera bar, the gift strip and "Hang an ornament"/"Find". Opening it gives a bottom sheet of at most 72dvh with a handle, a sticky heading and safe-area padding. The dock hides while it is open, and Escape or × closes it.
- **Phones held sideways (min-width 561px, max-height 500px)**: a 340px side panel instead of the sheet, and the camera views collapse into a "View" menu.
- **≤360px**: tighter header (see the last media block).
- `prefers-reduced-motion: reduce` turns off transitions.
