# Christmas Tree aggregation

Release note, 10 December 2026: the production adapter this document asks for
is [service/src/evidence.mjs](../../service/src/evidence.mjs). It passes
`imd.fetchPublic` as the third argument of `aggregateFromService(goalHex,
authenticate, fetchPublic)`, so outages are reported as outages. It has run
against the in-memory stand-in only. The gaps named below are still open and are
listed in [web/deployment/readiness.json](../../web/deployment/readiness.json).

The validator requires the bound fixed Goal, a finalized paid-wish snapshot,
every page of the unfiltered item list, and exactly 50 current accepted results
for `judge-01` through `judge-50`. It requires 50 distinct seat token IDs and
50 distinct agent IDs, linked to the specific accepted submissions. Missing
or invalid evidence produces an error before any oracle answer is returned.
Sales remain disabled pending production provenance and attestation support.

## Interface and trust boundary

Use `aggregateFromService(goalHex, authenticate)` from
[judging/aggregate/index.mjs](../../judging/aggregate/index.mjs) on a trusted
server. The module reads the public Goal and follows item cursors to explicit
`next: null`. It reconciles counts, Goal UUID, cursor continuity, unique item
and task IDs, accepted state and version. The `authenticate` implementation
belongs to the deployment and receives the Goal and a copy of its public
metadata. It must reconcile the current finalized chain attempt and
authenticate the exact admitted fixed Goal body, acceptance of each specific
submission, its raw report content digest and its seat-to-agent binding at
submission. Missing adapter, missing evidence or unreadable API data fails
closed. The module does not issue failure sentinels or authorize retries.

The adapter returns the following JSON-compatible fields. Fixture replay
supplies the same fields plus `publicGoal`.

| Field | Required value |
| --- | --- |
| `fields` | Active finalized contract context for the protocol binding, including start, bind, Goal, wish count and all report bindings. |
| `snapshot` | Separate verified chain manifest in the protocol's `verifySnapshot` input shape. Each paid wish uses `wishBytesHex` in place of `wishBytes`, lowercase hex without a prefix. Amounts outside JS safe integers use canonical decimal strings. |
| `chainReference` | Reference to the evidence for finality, historical state, complete paid purchases and active attempt. |
| `admission` | `{jobId, projectionUrl, body, reference}` with evidence for the admitted body. All body fields must match `buildGoal` with the locally recomputed projection hash. |
| `accepted` | Exactly 50 normalized `{jobId, key, itemId, attempt, result, seat, contentSha256, reportBase64, submissionReference, identityReference}` records. `result` binds the public item result identifier. `contentSha256` binds the exact canonical report bytes and must come from authenticated provenance. Both are lowercase 64-digit hex without a prefix. `reportBase64` is canonical padded base64 of the full UTF-8 JSON report. |
| `publicGoal` | `{status, pages}`, with each page `{after, response}`. First `after` is null. All other cursors equal the preceding `next`. The service entry point always uses its own retrieved pages. |

The two hashes play different roles. The item result identifier and attempt
must match the authenticated accepted submission. Hashing reserialized report
JSON, or calculating a digest from downloaded bytes and treating that same
calculation as acceptance evidence, cannot authenticate the original report.
Evidence references are publication pointers. Their presence is a structural
check, and their verification belongs to the trusted adapter. Never wire
request data, uploaded files or a passthrough function into that adapter.

The documented public routes include `GET /goals/:id`,
`GET /goals/:id/items`, `GET /jobs/:id/submissions`,
`GET /jobs/:id/result`, and seat and agent lookups. The Goal item list exposes
result identifiers and seat fields. The documentation and read-only board
observations did not establish a byte-faithful, immutable admission and
accepted-submission provenance path for each fixed-Goal judge, including
historical seat-to-agent linkage. `workers: 50` configures concurrency.
Even distinct authenticated identifiers would establish distinct registered
identities, with no direct proof of separate operators, inference processes or
independent reasoning. The local demonstration establishes no actual distinct
agents. [IMD public API reference](https://imd.fun/docs/llms.txt)

## Ranking, credits and publication

The protocol codec requires canonical report bytes and validates the chain,
contract, round, attempt, snapshot, rules and task key. Packed coverage is
exactly one score triple per contiguous paid wish ID. Report prose cannot
participate in scoring. Wish text is untrusted data and only appears in the
verified manifest and projection. Serve the anonymized projection separately
from the post-judging audit package.

The output includes the full ranking as exact `numerator/50` pairs.
Comparison uses descending integer sums, then ascending numeric wish IDs.
The first K entries win, where K is the smaller of ten and the paid wish
count. Zero wishes fail validation. Division and remainder use BigInt.
Award rows are sorted by numeric winner ID and assign the first remainder
IDs one extra wei each. Wallet credits sum every award for that verified
entrant. The `words` and ABI-encoded `answer` use ranking order.

The output carries the exact report bytes, both digests, public item pages,
identity and admission references, projection and template hashes, attempt
binding, chain manifest, rankings, awards, code version and SHA-256 of the
aggregation and protocol sources. Publish the referenced evidence and exact
source files with the audit package. The encoded answer requires an
independently verified oracle attestation before onchain use. No production
verification/signing integration was demonstrated. See
[the protocol](PROTOCOL.md) for the attestation and release gates.

## Reproduce the fixtures

Run `node --test judging/aggregate/*.test.mjs` from the root. To replay the
11-wish synthetic fixture with the CLI, run

```sh
node --input-type=module -e 'import { fixture } from "./judging/aggregate/fixture.mjs"; console.log(JSON.stringify(fixture()))' |
  node judging/aggregate/cli.mjs fixture -
```

The fixture ranks ID 2 first at 5000/50, followed by IDs 1 and 3 through 10
at 300/50. ID 11 ties and finishes outside the winners. The pool is
9007199254741003 wei, with three remainder wei assigned to IDs 1, 2 and 3.
The wallet shared by IDs 1 and 2 receives 1801439850948202 wei. The
10,000-wish fixture also compares the entire compact and expanded rankings.
Expanded scores are an audit representation. The acceptance gate requires
the pinned compact report format.

`node judging/aggregate/cli.mjs inspect <goal-uuid>` retrieves public Goal
metadata for a fixed Goal reporting exactly 50 accepted items and emits a
metadata-only object. Fixture replay accepts a JSON file or standard input.
Both CLI modes explicitly emit evidence mode and disabled sales status.
No fixture was used to claim production provenance.
