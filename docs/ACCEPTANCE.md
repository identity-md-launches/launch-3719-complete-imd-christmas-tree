# Acceptance record, 10 December 2026

How to read the status column:

- **Run**: carried out against the real thing (mainnet reads, IMD's public API, the built site).
- **Simulated**: carried out on a local fork or against the in-memory IMD stand-in. Keys, judges, reports and signatures are test-only.
- **Not run**: needs a fee, a signature, a host or a capability that was not available.

## Preserved behaviour

| Requirement | Status | Evidence |
| --- | --- | --- |
| Tree, frogs, slots, prices, mobile layout, RPC fallbacks | Run | Source unchanged apart from the listed fixes. Slot, picking and frog tests pass. [Screenshots](evidence/screenshots) |
| One ornament, one nonempty paid wish; repeat buyers get separate entries | Simulated | Service fork test: 12 purchases from 2 wallets gave 12 entries. Empty, underpaid and taken-slot purchases were refused. |
| Repeat buyers can win more than once, with one claim | Simulated | Same test: both wallets won more than one gift and claimed once. The contract ended at 0 wei. |
| 25/60/10/5, and 85% gifts without a referrer | Simulated | Site and service fork tests check exact wei amounts |
| Cutoff 2027-01-01 00:00 UTC | Run and simulated | Deadline read from mainnet. A purchase after it is refused on the fork. |
| Zero entries cannot settle | Simulated | Snapshot says `no_entries`, and `startAttempt` reverts |
| No redeployment, token, pool or Sepolia migration | Run | None made |

## Contract

| Requirement | Status | Evidence |
| --- | --- | --- |
| Source matches deployed bytecode | Run | Byte-equal after filling 7 immutable words, all the owner address. See [VALIDATION](../VALIDATION.md) |
| Chain state | Run | Finalized block 26599561, `0xdd313a8740b06270cf9ff8f381efc0ce083672ad7f9fc272786b7bcd0248d477`: sales never opened, no signer, no wishes, balance 0 |

## Judging service

| Requirement | Status | Evidence |
| --- | --- | --- |
| Finalized cutoff snapshot and complete paid-entry rebuild | Simulated | Real contract on a fork. Matches the onchain commitment byte for byte, including malformed UTF-8. Dropped logs are refused. |
| Canonical block checks, reorg and RPC failure | Simulated | Fork test: a snapshot from a dropped block is refused, disagreement and outage stop the service |
| Binding to chain, contract, round, attempt, Goal and rules | Simulated | The service's question text and rules hash equal the deployed contract's own output |
| Anonymized projection, wishes as untrusted data | Simulated | IDs and text only. Reports carry numbers, so wish text cannot reach the ranking. |
| Exactly 50 tasks, with the whole UTF-8 body checked | Run | 4,047 of 16,384 bytes including `requestKey`. IMD's free check found no blockers. Size boundary tested at 16,384 and 16,385. |
| 50 accepted reports from 50 different agents | Simulated | Repeated seats or agents, mismatched identities, wrong versions and changed files are all refused |
| Agent identity at submission time | Not run | The public data has the needed fields, but IMD documents no guarantee that they are historical |
| Scores 40/30/30, averaged, ties by wish ID | Simulated | `judging/` tests, recomputed in the service |
| Quote, payment, submission, status and results | Simulated | Built to IMD's documented routes with the standard x402 client |
| No double charges or jobs, safe retries, recovery after a crash | Simulated | Lost quote answer, lost payment answer, crash, repeated clicks, expiry and rejection each gave at most one charge |
| Judges separate from the verification panel | Simulated | Separate jobs. The service refuses a verdict if a judge sat on the panel. IMD has no option to prevent it. |
| Signed results checked before a simulated settlement | Simulated | 12 altered or replayed signatures refused. Settlement works once on the fork. |
| Authenticated failure and retry | Simulated | A signed failure voids the attempt, keeps the gifts and cannot be replayed. No production panel has been shown to sign one. |
| All fees shown before approval | Simulated | Panel test and [fee list](service/API.md#fees) |
| Paid rehearsal with IMD | Not run | No fee approval. No quote, payment, Goal or oracle request was made. |
| Hosting | Not run | No supported host. The service was started locally against mainnet, where it answered health, status and readiness, and refused to open judging before the cutoff. |

## Site

| Requirement | Status | Evidence |
| --- | --- | --- |
| New hostname in share metadata, images and referrals | Run | Browser check and unit test |
| "Credited refunds" removed | Run | Browser check |
| Full wish before purchase | Run | A 272-byte wish is shown uncut at 320, 390 and 1440 px |
| Allocation labels not clipped | Run | All four labels measured at 320, 390 and 1440 px |
| Status from live state, static notes labelled | Run | The Guide reads the contract. Release notes are dated and marked static. |
| Unfinished judging marked pending | Run | Browser check |
| Failed reads unavailable, not zero | Run | Browser check with every RPC blocked |
| Purchases gated on readiness and authorisation | Run | Unit tests and browser check: 9 of 11 checks open, Buy disabled |
| Wallets on real devices | Not run | Only an injected test wallet in headless Chromium |

## Publication

| Item | Status |
| --- | --- |
| This build at `christmastree.imd.site` | **Not live when this was written.** IMD publishes the committed `dist/` after the job. The last fetch, at 13:11 UTC, still returned the previous build (`index-BXyv-p0s.js`, old hostname in its share data). |
| Source URL and commit | Assigned by IMD when it publishes. This work starts from commit `0243d7da4a4337ae8b16bcdf15bb4ead736fd68f`. |
| Service URL | None |

After publication, check that `https://christmastree.imd.site/imd-deployment.json` has the same SHA-256 as `dist/imd-deployment.json`.

## Why sales stay closed

Each item below must be solved first. The live list is in `web/deployment/readiness.json`.

1. A fee-approved run of `goal.start`, through to 50 accepted reports.
2. A guarantee from IMD that all 50 tasks go to different agents.
3. A statement from IMD that the agent on a submission is the one at acceptance time.
4. A final Goal state that rules out a later verdict, and proof that the panel signs the failure answer.
5. A fee-approved oracle request that ends with at least 50 matching seats. The largest list-answer panel found had 70 seats and needed 49.
6. A way to keep the 50 judges off the verification panel. If seats are drawn at random from about 900 agents, an overlap is nearly certain.
7. A commitment from IMD about the signer, because opening sales freezes it.
8. A host for the service.
9. Owner review, `setJudgingTerms`, and then a separate sales authorisation.
