# Judging service: HTTP interface

The service is in [service/](../../service). It connects the contract, the site and IMD's documented paid-request API. It is not hosted anywhere yet, so no public address exists.

It never holds a wallet key. It returns typed data to sign, checks the signatures, and forwards them once.

## Routes

All answers are JSON. Errors are `{error, message}` with a 4xx or 5xx status. Numbers larger than a JavaScript integer are decimal strings.

| Route | What it does |
| --- | --- |
| `GET /v1/health` | `{ok, journal}`. `journal` is the result of re-checking the event hash chain. |
| `GET /v1/readiness` | The 11 release checks, with evidence and what is missing (`imd-tree-readiness-v1`). Cached for 5 minutes. |
| `GET /v1/status` | Contract state at a finalized block, agreed by at least two RPC providers. Fails instead of returning zero. |
| `POST /v1/judging-requests` | Anyone, after the cutoff. Returns the next step and its fee. Never charges. Asking twice returns the same order. |
| `GET /v1/judging-requests/:id` | Current state of an order, after checking it against IMD's own record. |
| `POST /v1/judging-requests/:id/approve` | Body `{payer, fee}`. `fee` must repeat the amount, asset, recipient, network and quote hash that were shown. Returns `paymentTypedData`. |
| `POST /v1/judging-requests/:id/payment-signature` | Body `{signature}`. Returns `approvalTypedData`. |
| `POST /v1/judging-requests/:id/submit` | Body `{quoteSignature}`. Sends the payment once. A repeated call only checks the outcome. |
| `GET /v1/results` | Judging progress, or the recomputed ranking from 50 checked reports. |
| `GET /v1/settlement` | The signed result, checked and simulated, as an unsigned transaction for a wallet to review. |
| `GET /v1/projections/:sha.json` | The anonymized wishes the judges read: IDs and text only. Immutable. |
| `GET /v1/evidence/:sha.json` | The full audit package: reports, hashes, identities, ranking. Immutable. |

A browser may POST only from `https://christmastree.imd.site`. Bodies are limited to 16,384 bytes. Limits per client address are 120 reads and 20 writes a minute.

## Order states

```
created > quoted > approved > payment_signed > submitting > processing > admitted
```

| State | Meaning for the payer |
| --- | --- |
| `awaiting_owner_start` | The owner has to send `startAttempt()`. No fee is due. |
| `quoted` | The fee is shown. Nothing is charged until two signatures are given. |
| `submitting` | The payment was sent and the outcome is unknown. Never pay again from here. |
| `processing` | IMD has the payment and has not opened the job yet. |
| `admitted` | Paid and opened. For the Goal step, `ownerTransaction` holds the `bindGoal` proposal. |
| `payment_rejected` | IMD refused the payment. A new quote becomes possible once IMD confirms that this one expired unpaid. |
| `payment_failed`, `expired`, `refused` | Nothing was charged. A new request may be made. |
| `refused_after_payment` | IMD took the fee and refused the job. The service never retries this by itself. |
| `ended_unsigned`, `attestation_expired` | Oracle step only. A new oracle request, with its own fee, may be made. |

## IMD routes used

Read from `https://imd.fun/docs/llms.txt` and `https://api.imd.fun/openapi.json` on 2026-12-10 at 11:58 UTC. SHA-256 of what was read:

- llms.txt: `6720cf5a783a5e71ed6a40c65ba9e82d5dc4dcf2c191f35c0fbcdef2001e87cf`
- openapi.json: `9b04c386ad9529e2d80681d3c8581d0223e5184748cf49ec04eeb90af5056377`

| IMD route | Use | Called for real in this release? |
| --- | --- | --- |
| `POST /requests/check` | Free check of the exact 50-task body | Yes: no blockers |
| `POST /requests/quote` | Opens an order for `goal.start` or `oracle.request` | No |
| `POST /requests/:id/submit` | x402 v2 challenge, then payment plus `QuoteApproval` | No |
| `GET /requests/:id` | Reconciliation | No (needs an order) |
| `GET /goals/:id`, `/goals/:id/items`, `/jobs/:id/submissions`, `/artifacts/:sha256` | 50 accepted reports and their agents | Read for a public Goal, to confirm the shapes |
| `GET /oracle/requests/:id`, `/attestation` | Panel members and the signed result | Read for public requests, to confirm the shapes |

No quote was requested, not even an unpaid one, because the work order did not approve a real-service rehearsal.

## Limits checked

| Limit | Value | Where it is enforced |
| --- | --- | --- |
| Whole `POST /requests/quote` body in UTF-8, including `requestKey` | 16,384 bytes | `service/src/envelope.mjs`. The boundary was confirmed on the free check route, which shares the limit: 16,384 bytes passed and 16,385 returned 413. |
| Goal items and workers | 50 each | The generator always makes 50 tasks, and throws if the body does not fit. It never drops or shortens one. |
| Brief once filled | 3,000 characters | `service/src/envelope.mjs` |
| Report file | 64,000 bytes | `service/src/imd.mjs` |
| Fee per action | 0.5 IMD at most | `service/config/mainnet.json`, `payment.maxAmount` |

The complete Goal body is 4,047 bytes for the site's own hostname. An earlier version repeated the projection address in all 50 tasks and used 15,304 bytes.

IMD's live schema accepts only lowercase placeholder names, so the inherited `{{taskKey}}` template was refused. This release uses `{{task}}`. That changes `TEMPLATE_HASH` and the rules hash from the earlier draft, which had never been set onchain.

## Fees

| Step | Fee | Paid by |
| --- | --- | --- |
| `goal.start` with 50 judges | 0.5 IMD | Whoever requests judging |
| `oracle.request`, 75 seats, quorum 50 | 0.5 IMD | Whoever requests the verdict |
| `startAttempt`, `bindGoal` | Ethereum gas | Owner |
| `settle`, `claim` | Ethereum gas | Whoever sends it |

A payer who has not used Permit2 with IMD before also needs a one-time token approval, which costs gas. A retry after a failed attempt costs both IMD fees again. Gifts are never used: the service has no path from the contract balance to a fee.
