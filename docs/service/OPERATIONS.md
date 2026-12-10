# Running the judging service

Sales are closed and the service is not hosted. This is the plan for when a host exists.

## What the host must provide

- A long-running Node 24 process with public HTTPS at a stable address. Judges fetch the wishes from it.
- A persistent disk for one SQLite file. The journal is the only record of who paid for what.
- One instance only. Locks are in-process, with a compare-and-set in the database behind them.
- Outbound HTTPS to `api.imd.fun` and at least two Ethereum RPC providers.

IMD's site hosting serves static files only, so it cannot run this. No other supported host was provided. That is the `service-hosting` check.

## Start

```sh
cd service
npm ci
npm test
IMD_TREE_DB=/data/journal.db IMD_TREE_PUBLIC_ORIGIN=https://your-host npm start
```

| Variable | Meaning |
| --- | --- |
| `IMD_TREE_DB` | Path of the journal. Required. Created with mode 0600. |
| `IMD_TREE_PUBLIC_ORIGIN` | The service's public HTTPS origin. Without it no Goal can be requested. |
| `IMD_TREE_PAID_ACTIONS` | `enabled` allows fees to be approved. Anything else keeps them off, which is the default. |
| `IMD_TREE_RPC_URLS` | Comma-separated RPC list to replace the public ones. |
| `PORT`, `HOST` | Default `8787` on `127.0.0.1`. Put a TLS proxy in front. |

Behind a proxy all clients share one address, so set the per-client rate limit in the proxy as well.

After the cutoff, at least one RPC provider must still serve contract state at the last block before 2027-01-01 00:00 UTC, and two must agree on it. Use archive endpoints: public ones often keep only recent state.

## Judging, step by step

| # | Who | Action |
| --- | --- | --- |
| 1 | Nobody | Wait until the first block at or after the cutoff is finalized (about 15 minutes). |
| 2 | Owner | Review and sign `startAttempt()`. This opens a one-hour window. |
| 3 | Anyone | Request judging, review the 0.5 IMD fee, sign twice. Refused when less than 15 minutes of the window remain. |
| 4 | Owner | Review and sign `bindGoal(goalId)`, using the proposal in the admitted order. |
| 5 | 50 judges | Score every wish. `GET /v1/results` shows progress. |
| 6 | Anyone | Request the verdict, review the second 0.5 IMD fee, sign twice. |
| 7 | Service | Checks the signature, question, window, panel and its separation from the judges, compares the answer with its own ranking, then simulates `settle`. |
| 8 | Anyone | Review and send `settle` from a wallet. |
| 9 | Winners | Each wallet sends one `claim` for all its wins and referral credit. |

With no paid wishes, the service reports `no_entries` and the contract refuses `startAttempt`.

## Fee approval

1. A fee is fixed by an IMD quote that lasts 10 minutes.
2. The site shows the amount, token, recipient, gas and expiry before the approve button.
3. The approval must repeat those exact values. A different amount is refused.
4. The wallet signs a Permit2 payment for that amount and recipient, then an approval bound to the payment's hash.
5. A quote above `payment.maxAmount` is refused even if the payer agrees. Raising it is a reviewed config change.

To rehearse with real fees, someone with authority must approve the spend in writing first. This release did not have that approval.

## Reconciliation and recovery

The service writes the request key, order token and exact bytes to disk before it contacts IMD. On start and every 30 seconds it re-reads every open order from IMD. It never signs, re-quotes or pays during recovery.

| What happened | What the service does |
| --- | --- |
| The quote answer was lost | Repeats the same key and bytes. IMD returns the same order. |
| The payment answer was lost | State stays `submitting`. Reads the order. If IMD never saw the payment, sends the identical bytes again. |
| It crashed after the payment | Same, after restart. No new signature is needed. |
| The quote expired | Closes the order only after IMD confirms that it is unpaid. |
| Paid, but the attempt expired unbound | Do not pay again. Anyone may send `voidExpiredAttempt()`, then the owner starts attempt 2. The unused Goal cannot be reused: its answers are bound to attempt 1. |
| `refused_after_payment` | Stops. Contact IMD with the order ID from the journal before doing anything else. |
| The oracle panel disagreed | The order ends as `ended_unsigned`, and a new oracle request may be made for a new fee. |
| The signature expired | A new oracle request is the only documented way to get a fresh one. The verdict does not change. |
| A judge also sat on the panel | `panel_overlap`. Nothing is proposed. A new panel can be requested once that signature expires. |
| The Goal ended without 50 valid reports | Results say `unusable`. The panel may sign the all-ff failure. Settling that voids the attempt and keeps the gifts for a retry. |
| A reorg or disagreeing RPC | Stops with `reorg` or `rpc_disagreement`. Check the providers. Nothing is cached as final. |
| IMD is down | Stops with a 503. An outage is never treated as a failed Goal. |

## Backup

Copy the database with `sqlite3 journal.db ".backup copy.db"` after every paid step, and keep the copy private: it holds order tokens. `/v1/health` re-checks the event hash chain, and the service refuses to start if the chain is broken.

Restoring an old copy is safe for orders it knows about, because IMD's record decides. A paid order missing from the copy must be added back from a newer one before anyone requests judging again. Otherwise a second fee could be charged.

## Signer

Every public attestation read on 2026-12-10 was signed by `0x5598aa9146215bc13eb26f2c692ad1461fd32982`. IMD documents no rotation notice or continuity promise. `openSales()` freezes the signer for good, so if IMD changed keys the gifts could not be paid out. Get a written commitment first.

## Opening sales later

1. Close all open checks: `npm run readiness` lists them.
2. Regenerate [the proposals](../owner/setup-proposals.json) with `npm run proposals -- ../docs/owner/setup-proposals.json`. Review the signer, rules hash and calldata.
3. The owner signs `setJudgingTerms`. Check that `rulesHash()` equals the proposal.
4. Regenerate `web/deployment/readiness.json`. After the owner authorises sales in writing, set `salesAuthorized` to `true` in that file. The build refuses this while any check is open.
5. Rebuild and publish the site, then the owner signs `openSales()`. This cannot be undone.
