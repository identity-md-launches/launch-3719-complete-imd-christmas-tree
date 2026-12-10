# Validation, 10 December 2026

Node 24, Foundry 1.9.0, headless Chromium from Playwright 1.65.2 with software WebGL. Requirement by requirement results are in [docs/ACCEPTANCE.md](docs/ACCEPTANCE.md).

## Contract

| Check | Result |
| --- | --- |
| Code at `0xfe324945bf6dd21f293cfadeabf2515a76874055`, chain 1 | 19,486 bytes, keccak256 `0xca2246b2ae1aadab03e2e90a4011d54cafa0d1c41648cfe2bf8a42cbfdd2b6f5` |
| Built from `contracts/` (solc 0.8.30+commit.73712a01, optimizer 200, Cancun, no metadata) | Byte-equal after filling 7 immutable words, all `0x48e4e74fe1d0c14404ceb57b9fec5b21329c6ec9` |
| ABI hash | `b44fae9f3cff8d58c1ebacb4416c7a2661344fc622b5ae1480e2ad7f81a140cd`, re-checked by every site build |
| Deployment | Transaction `0x49659dddcc5fa211709eff0b17d120d7038d3b5e54984e0d4c834bd95674fe4c`, block 26599026 |
| State at finalized block 26599561 (`0xdd313a8740b06270cf9ff8f381efc0ce083672ad7f9fc272786b7bcd0248d477`) | Owner and fee beneficiary as expected. Sales never opened, not settled, signer and rules hash zero. No wishes, attempts, gifts or balance. Deadline 1798761600. |

`npm --prefix service run readiness` repeats the code, owner and state checks through two agreeing public RPCs. The result is stored in `web/deployment/readiness.json`.

## Commands and results

| Command | Result |
| --- | --- |
| `npm --prefix web run build` | Passed, including typecheck and 8 model digests |
| `IMD_FORK=1 npm --prefix web test` | 41 passed. 3 of them run on a local mainnet fork. |
| `npm --prefix service test` | 20 passed (rerun after the finality-quorum fix below) |
| `npm --prefix service run test:fork` | 9 passed (one flow in 8 steps) on a local mainnet fork, before the finality-quorum fix. Rerun after it: see below. |
| `node --test judging/aggregate/aggregate.test.mjs judging/protocol/protocol.test.mjs` | 29 passed |
| `node web/tests/e2e/site.mjs …` on the built site | 39 of 39 passed, [log](docs/evidence/browser-checks.txt) |
| Design probe, `taste.mjs` | 16 of 16 passed |

What the required cases covered:

| Case | Where | Result |
| --- | --- | --- |
| Purchase on a fork | Both fork suites | Exact splits. Wrong price, empty wish, taken slot and late purchase refused. |
| Repeat buyer, several wins, one claim | Both fork suites | Claims equal the wins plus referral credit. The contract ends at 0 wei. |
| Zero entries | Service fork suite | `no_entries`, and `startAttempt` reverts |
| Reorg, RPC failure | Service fork suite | Old snapshot refused. One dead provider is tolerated. Disagreement or total outage stops the service. |
| Tampering, replay | Both service suites | 12 altered attestations refused. An altered signature, a second settlement and a replayed failure revert on the deployed contract. |
| Size limits | Service tests, IMD free check | 16,384 bytes accepted, 16,385 refused, with one-, two- and four-byte characters |
| Recovery | Service tests | One charge after a lost answer plus a restart. Identical bytes resent when the payment never arrived. |

The fork suites impersonate the owner and use a public anvil key as oracle signer, on the fork only. The 50 judges, their reports and the panel are synthetic.

### Revision: finality and canonical hashes from one quorum

An independent review reported that `finalized()` in `service/src/chain.mjs` kept only the providers' finalized *heights*, then fetched the block at that height, and every cutoff header, from a fresh quorum of all providers. With four providers, A and B finalizing branch a at 105 but failing numbered reads, and C and D finalizing only 102 on branch b, the old code accepted branch b's blocks 103 and 104 as the finalized cutoff. That reproduced exactly with the previous `chain.mjs`: `ACCEPTED 105 0xbbbb…0069 103 104`.

The fix, in `service/src/chain.mjs` (`finality()`) and `service/src/rpc.mjs` (`subset()`):

- Each provider's own finalized block is kept, with that provider.
- Two providers that finalized the same height with different hashes stop the service with `rpc_disagreement`.
- The height used is the highest one that `agreement` providers call finalized. The quorum is the providers finalized at or above it. Each member's block at that height comes from its own finalized answer, or from that same provider by number. Every member that answers must give the same hash, and at least `agreement` must answer. Otherwise the service stops with `rpc_disagreement` or `rpc_unavailable`.
- A lagging provider's finalized block is checked against the quorum's block at that height. A block off the quorum's chain is `rpc_disagreement`.
- `getCode`, the cutoff binary search and both cutoff headers are read only from that quorum, and only at or below its finalized height. `assertCanonical` works out finality again and re-reads both headers from the new quorum. If finality has fallen back below a header, that is a `reorg`.

Results:

- The reviewer's scenario now fails closed with `rpc_unavailable`.
- The new test *Finality and canonical hashes come from one quorum* checks:
  - the reviewer's case, which is refused, and C/D are never asked for blocks above 102;
  - the same case on one branch, which is still refused;
  - conflicting finality at the same height;
  - a lagging provider finalized off the quorum's chain;
  - a provider that contradicts its own finalized block;
  - a healthy four-provider quorum, where the cutoff blocks come only from the finalizing providers;
  - re-verification after a hash change or a fall back in finality.
- `npm --prefix service test`: 20 of 20 passed.

The service fork suite was rerun three times after the fix. It did not complete on this machine. On the default `ethereum-rpc.publicnode.com` upstream, step 1 passed: the adapter's finalized deployment and status check ran on anvil through the new quorum code. A plain owner transaction then never confirmed (180 s viem receipt timeout), and `anvil_mine` timed out. On `eth.drpc.org`, anvil did not start within the 90 s setup limit. On `rpc.flashbots.net`, the upstream refused the fork's historical `eth_call`, and `anvil_mine` timed out again. Each later step then failed because a timed-out warp left the fork past the cutoff. These are upstream and fork-node timeouts, before or outside the changed code. The fork result for this revision is **not established**. Rerun it with `IMD_FORK=1 IMD_MAINNET_RPC=<reliable archive RPC> npm --prefix service run test:fork`.

### Corrections made along the way

- IMD's live schema refused the inherited Goal template because of an uppercase placeholder name. It now passes the free check.
- A site fork check read the claim balance at a block number cached by viem, and so failed on some runs. The test now asks for a fresh one. The site already did.
- The all-RPCs-failing browser check needs up to 80 seconds here, because software WebGL slows the page. The wait is now longer.

## IMD evidence

- 9,140 public attestations listed. All name signer `0x5598aa9146215bc13eb26f2c692ad1461fd32982`.
- 35 of them answer with a list of 32-byte values, the type this contract needs. All 35 were read. The largest panel had 70 seats with quorum 49.
- Public Goal `f0dc4094-b777-4a62-b803-ad13a67e1523` had 50 accepted items from 50 different agents. Its onchain receipt was still queued five days later.

## Design review

All six domains of the pinned Better Interface guide were reviewed on the built site. The core principles were applied; the long appendices were consulted only where relevant.

| Domain | Finding | Fix |
| --- | --- | --- |
| Accessibility | Medium: readiness status must not rely on colour | Each row says Verified, Not verified or Missing (`web/src/App.tsx`, `Readiness`) |
| Layout | High: allocation labels clipped, and the 5% share had none | Bar without text, plus a full legend (`web/src/ui/Guide.tsx`, `.split-key` in `web/src/styles.css`) |
| Layout | High: the wish was cut to two lines before purchase | Whole wish shown (`.wish-full` in `web/src/styles.css`) |
| Layout | Medium: changing tab kept the old scroll position, landing mid-panel | Panel returns to its top (`web/src/App.tsx`) |
| Writing | High: static text presented as current status | Guide status reads the contract, and release notes are dated |
| Writing | Medium: "credited refunds" contradicted the no-refunds rule | Removed |
| Typography | None open: 1 family, 3 weights, 5 sizes | |
| Colors | Medium: text showed through the sticky headings | Opaque heading backgrounds (`--surface-solid`) |
| UI | High: Buy depended on the contract alone | Also needs every check verified and the owner's authorisation (`web/src/release.ts`) |

Screenshots at 320, 390 and 1440 px are in [docs/evidence/screenshots](docs/evidence/screenshots): first screen, full wish, and allocation labels. The Judging tab is shown at 390 px.

Not checked: screen readers, native 200% zoom, right-to-left text, real phones, real wallet extensions, WebKit, and text contrast over the 3D scene.

## Live site

Fetched at 13:11 UTC: HTTP 200, with the previous build (`index-BXyv-p0s.js`) and the old hostname in its share data. IMD publishes this repository's `dist/` after the job, so the new build could not be checked at the hostname.

Build identity of this release: script `index-UvDPkGPu.js`, `dist/imd-deployment.json` SHA-256 `c460c8a4afb9b94191f0f6e051727bb3cd5c4b967519acfd6a69e5e614a86518`. That file lists the SHA-256 of all other exported files.

## Limits

- No paid IMD call was made, so quoting, payment, judging and signing are unproven against the real service.
- The service has no host. Its browser panel was tested with canned answers, not in a deployed setup.
- The site shows order status and fees but not the settlement transaction. That comes from `GET /v1/settlement`, to be sent from a wallet.
- The judging terms differ from the earlier published draft (lowercase placeholder, shorter Goal body). Nothing had been set onchain.
