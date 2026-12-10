# Christmas Tree judging protocol v1

The dependency-free Node entry point is [index.mjs](../../judging/protocol/index.mjs).
The executable frozen question, sorted definition entries and task text are in
[terms.mjs](../../judging/protocol/terms.mjs). Production signer is unset.
Keep sales disabled until the integration and contract blockers below are closed.

## Frozen terms and question

`PANEL_TERMS` sets the oracle panel size, minimum quorum and minimum agreed
to 50 each. Those votes verify the work already produced by the 50 original
judges. The three numbers are minimums; the contract also requires more than
half of the attested panel to have given the signed answer
(`2 * agreed > panelSize`). `frozenTerms(signer)` returns the arguments for
`setJudgingTerms(signer,panel,quorum,agreed,question,entries)`.
`frozenRulesHash(signer)` computes exactly
`keccak256(abi.encode(address,uint16,uint16,uint16,string,(string,string)[]))`
over those arguments, using standard Solidity ABI offsets and padding. Use an
independently verified signer distinct from the owner. The module supplies
`PRODUCTION_SIGNER = null`. A syntactically valid signer passed to the encoder
still requires production verification.

The static task template commitment is Ethereum Keccak-256 of UTF-8 compact
`JSON.stringify(TASK_TEMPLATE)` with field order
`objective,brief,taskKeys,output,researchOnly,workers`, with output fields
`format,maxBytes`. The template includes the literal substitution markers
and the ordered 50 keys. The resulting hash
`0xaaba7b721a63cbfff830f95db84eb7fd073e07ff9cc9c54dec22553540509d36`
is in the frozen `template` definition. Compute and freeze rules after hashing
the static template, produce the projection using those rules, and only then
substitute its URL/hash and the individual task key. The Goal UUID is assigned
by the service after creation, then bound onchain. It is absent from both
projection and report. This order has no circular commitment.

`attemptContext(fields)` normalizes shared identifiers. Given contract state,
`binding(fields)` emits the following exact format, with lowercase hex and
unpadded decimal fields.

```text
contract=<address>;chain=<uint256>;round=1;attempt=<uint256>;start=<uint64>;bind=<uint64>;goal=<bytes16>;snapshot=<bytes32>;rules=<bytes32>;wishes=<N>;k=<K>
```

`start` and `bind` are onchain timestamps in seconds. All hex fields start with
`0x`. `goalHexToUuid` and `goalUuidToHex` convert directly between 16 bytes
and the API's 8-4-4-4-12 UUID text in byte order. The nil UUID is invalid.
`winnerCount(N)` requires 1–10,000 paid wishes and returns `min(10,N)`.
The binding is at most 491 characters under the encoded integer bounds.

`questionDocument(fields,window)` emits the exact compact UTF-8 JSON expected
by the Solidity view. Keys are `answerType,chainId,definitions,evidence,head,
question,v,window` in that order. `answerType` is `bytes32[]`, `evidence` is
`panel`, `head` is exactly K, and `v` is 1. The definitions object starts with
the generated `binding` and follows with the frozen entries in ascending ASCII
key order. The window uses `fromBlock,toBlock` in that order, both absolute
integer block numbers. Hash the exact bytes with `questionHash`, with no
trailing newline. The frozen question is 705 ASCII characters. Static
definition keys are at most 10 characters and their values at most 394.
`oracleRequest` adds the separate panel, quorum, validity and consumer
fields for the API. They are not part of the hashed document. By default it
asks for `ORACLE_PANEL`, a 75-seat panel with a quorum of 50: the frozen 50
matching seats, two thirds of the panel, with room for 25 silent or differing
seats. A request for 50 of 50 is still accepted by the contract but gets a
signature only if every seat answers identically, and a bound attempt has no
exit without one. `oracleRequest(fields, window, { panelSize, quorum })`
takes other values and refuses any the contract could not accept: a panel
below 50 or above 100, a quorum below 50, or a quorum that is not more than
half the panel (100 seats need 51). A question, key or value that is exactly
`0x` and 40 or 64 hex digits must be lower-case, as the intake lowercases it
before hashing; the encoder and the contract both refuse the upper-case form.
Compare the returned quote's canonical question hash to
the contract view before authorization. Supply a finalized historical window
on the contract chain, ending at the last pre-cutoff block, and verify the
attestation's block hash independently. The documented API requires the
window end to be at least five blocks behind the head. [IMD service reference](https://imd.fun/docs/llms.txt)

## Finalized snapshot and judge inputs

`verifySnapshot(fields,evidence)` accepts the following data from a chain
adapter that has authenticated the intended chain, contract, attempt and
finalized state.

| Input | Meaning |
| --- | --- |
| `lastBefore`, `firstAtOrAfter` | Headers `{number,timestamp,hash,parentHash}`. Read the canonical finalized chain. Prove the headers are adjacent and straddle 1798761600. |
| `paidWishes` | Every paid purchase in ID order, as `{id,buyer,slot,wishBytes}`. `wishBytes` is a Uint8Array containing raw event bytes. |
| `state` | Historical `wishCount,wishesHash,snapshotHash,totalGiftContributed,rulesHash,signer` at the last pre-cutoff block. |
| `fields` | `chain,contract,round,attempt,snapshot,rules,wishes` from authenticated contract state, plus `start,bind,goal` for the bound question. Before creating a Goal, use the same started attempt and omit the as-yet unassigned `bind,goal`. |

Reconstruct only from successful purchases before cutoff, verify the full
event set and historical state with a finalized Ethereum view, and compare
against the attempt's snapshot. The module checks adjacency, timestamps,
ID order, unique slots, raw byte limits, contract commitments and the frozen
rules for the supplied signer. It recomputes
`keccak256(abi.encode(prev,id,buyer,slot,keccak256(wishBytes)))` starting
at zero, using `(bytes32,uint256,address,uint16,bytes32)`. It then hashes
`abi.encode(chain,contract,round,count,wishesHash,totalGiftContributed)`
as `(uint256,address,uint256,uint256,bytes32,uint256)`. Finality and canonical
ancestry are the chain adapter's responsibility. The two headers alone do
not establish either.

`projectionDocument` outputs compact UTF-8 JSON in this field order
`schema,chain,contract,round,attempt,snapshot,rules,wishes`. Schema is
`imd-tree-projection-v1`. Chain, round and attempt are canonical decimal
strings. Contract and both hashes are lowercase hex strings. Wishes are
`{id,text}` in ascending ID order, with numeric IDs. Decode raw bytes as
UTF-8 with replacement for malformed sequences and preserve the BOM, with
no trimming or normalization. The raw bytes still govern the contract
commitment. `projectionHash` hashes the exact public JSON bytes. Publish
those immutable bytes at a canonical HTTPS URL. The private adapter input
includes buyer, slot and pool, while judges receive only the projection.
Public chain data and personal details entered directly in wish text can
still identify buyers. Render text as text and treat it as untrusted data
throughout. Never execute, follow or interpolate wish text into instructions.

`buildGoal(projectionUrl,projectionHash)` returns the fixed, research-only
body for `goal.start` with exactly `judge-01` through `judge-50`. The projection URL
and hash are written into the shared brief once, and each item carries one var, `task`. The live
schema accepts only lowercase var names.
The documented 50-worker setting limits concurrency. The verifier establishes
50 distinct accepted reports separately. [IMD service reference](https://imd.fun/docs/llms.txt)

## Reports, evidence and ranking

`encodeReport(fields,taskKey,scores)` and
`decodeReport(report,fields,taskKey)` write and check compact UTF-8 JSON
with fields in this order.

```text
schema,chain,contract,round,attempt,snapshot,rules,taskKey,scores
```

Schema is `imd-tree-report-v1`. Context has the same encoding as the
projection. The task key comes from verified public item metadata, then is
checked against the report. `encodeScores` and `decodeScores` implement
standard canonical padded base64 over exactly `2*N` bytes. Wish ID `j`
uses bytes at offset `2*(j-1)`. The unsigned big-endian word is
`(s << 10) | (o << 5) | i`, with integer sincerity 0–40, originality 0–30
and positive impact 0–30. For `[40,30,30],[1,2,3]`, the bytes are
`a3de0443` and base64 is `o94EQw==`. Reject noncanonical base64, reserved
out-of-range values and incomplete reports. Canonical report JSON uses native
compact JSON serialization with no extra fields or duplicate keys. The decoder
ignores ASCII whitespace, so a trailing newline does not waste an accepted report; `contentSha256` still binds the raw bytes. The maximum-width test with 10,000 wishes yields 20,000
packed bytes, 26,668 base64 characters and a 27,137-byte report. The API's
documented fixed Goal JSON output limit is 64,000 bytes. [IMD service reference](https://imd.fun/docs/llms.txt)

`evaluateGoal(fields,projection,evidence)` consumes a projection from
`verifySnapshot` and a *trusted normalized view* assembled server-side from
authenticated service evidence.

| Input | Meaning |
| --- | --- |
| `admission` | `{jobId,projectionUrl,body}` or null while unavailable. `body` is the canonical admitted fixed body, reconstructed only from authenticated request and admission evidence. It must equal the generated body for the verified projection. |
| `items` | Rows `{jobId,key,state,seat:{tokenId,agentId},report}`. Source the Goal ID from the authenticated list envelope and reconcile every page and the accepted submission provenance. Only accepted reports with verified identity evidence may be supplied. IDs are canonical unsigned integers. Use an empty list while no rows are available. |
| `terminalFailure` | Optional `{jobId,reference}` pointing to publicly verifiable irreversible terminal evidence. Supply only after authenticating the evidence, reconciling all pages and accepted outputs, and proving a valid verdict cannot be produced. |

Fetch `GET /goals/:id` and paginate `GET /goals/:id/items` until `next`
is null. The documented public item interface includes key, result, seat and
files. Public access alone does not establish immutable admission, result
provenance, irreversible failure or the seat-to-agent identity binding.
`evaluateGoal` checks the normalized data and has no network authentication
or signing authority. Application code must prevent public callers from
supplying their own evidence view. [IMD service reference](https://imd.fun/docs/llms.txt)

Require every expected task exactly once and distinct token IDs **and** agent
IDs among accepted reports. Rank wishes by descending integer sum of all
three dimensions across all 50 reports, then by ascending wish ID. Dividing
each sum by 50 yields the exact mean and preserves order. Keep the highest
K IDs in rank order. Each ID wins an equal share. The current contract sorts
winning IDs for allocation and credits one extra wei to the smallest winning
IDs until the remainder is exhausted. It accumulates awards to the same
wallet. Publish all 50 raw reports, task and seat evidence, the projection,
the finalized snapshot evidence, the aggregation code and ranked winners.
A terminal failure must publish its proof and preserve the gift liability.

## Attestations, retries and release gates

`evaluateGoal` returns `pending`, `complete` or `failed`. Pending has no
answer, including when a job is delayed or an accepted file is unavailable.
Invalid supplied evidence raises an error unless authenticated terminal proof
establishes failure. A complete valid verdict takes priority over terminal
failure. Age, an expired signature and a transient API failure cannot
authorize supersession.

`answerWords` encodes exactly K distinct nonzero in-range IDs as zero-padded
bytes32 words. `failureWords` produces exactly K all-ff words.
`encodeAnswer` returns the canonical `abi.encode(bytes32[])` bytes: offset
32, length K, then K words. A mixed sentinel, empty answer or partial list is
invalid. A signed failure voids the active attempt and permits a retry with a
fresh attempt and a new UUID. Valid success settles once. The existing
contract's signed question binds the Goal and attempt. Its replay checks use
the active attempt, used request IDs and the settled round flag.

The documented signer format is EIP-712 domain `IdentityMD Oracle`, version
`2`, the chain ID and the target verifying contract. Retrieve the attestation
from `GET /oracle/requests/:id/attestation`. Require the verified frozen signer,
consumer, question hash, exact answer, the panel minimums, valid signing time,
reconciled block hash and fresh request. The service encodes enum 5 for
`bytes32[]` and left-aligns 16-byte request and panel job UUIDs in bytes32. The
oracle panel job ID is distinct from the bound original-judge Goal UUID.
[IMD service reference](https://imd.fun/docs/llms.txt)

External dependencies requiring production evidence before sales:

- A finalized Ethereum RPC and independently verified deployment/ABI that
  supply full paid logs, historical raw bytes and state, cutover headers,
  active attempt metadata and the actual question and attestation digest.
- An immutable public projection host available to all judges, with allowance
  for 10,000 wishes, and working worker access to compute full reports.
- The fixed Goal API admitting the exact 50-item body. Obtain requester
  approval of displayed fees before paying. The docs describe `goal.start`
  using x402 on Ethereum. The integration must persist quotes, order IDs,
  payment and Goal UUID, reconcile ambiguous outcomes and serialize attempts
  and payments. Browser clients receive no secrets and fees never access the
  gift pool. Verify the supported recovery behavior end to end.
- Authenticated admission-to-result provenance, byte-faithful public report
  retrieval up to the report cap, verified seat-to-agent binding, 50 actual
  distinct agents scoring independently, and an authoritative terminal state
  or evidence that expressly rules out a valid verdict. Documented field
  presence and concurrency limits alone do not prove these properties.
- An oracle service path that verifies the exact snapshot, template, all
  original reports and identity evidence, then attests to the computed answer
  for this consumer. Verify quota, availability of 50 agreeing independent
  panel seats, support for exact-length answers and the repeated all-ff
  failure sentinel, signer provenance, and recovery or re-attestation without
  discarding the verdict. The predecessor's historical uint256 attestation
  establishes a format example only. [IMD service reference](https://imd.fun/docs/llms.txt)
- A bound attempt has no time-only expiry in the released contract. Nobody
  can void it by waiting, and a verdict signed at any later time for the same
  bound Goal still settles. Only a result signed by the frozen signer ends it:
  a verdict pays, and the all-ff failure voids it for a retry. An unbound
  attempt can be voided by anyone one hour after it started. A misbound or
  abandoned Goal therefore does not release itself: it needs the signed
  failure. Before any unbound-attempt recovery, reconcile paid but unbound
  Goals with the payment service.

## Reproducing local checks

Run `node --test judging/protocol/*.test.mjs` from the repository root.
[vectors.json](../../judging/protocol/vectors.json) includes a synthetic
snapshot, exact question JSON, hash, and packed report. To independently
reproduce the hashes, use `cast keccak` on the exact `document` string and
`cast abi-encode 'terms(address,uint16,uint16,uint16,string,(string,string)[])'`
with the signer and exported terms, then `cast keccak` on the resulting ABI
hex. The vector question hash is
`0x59e777208637448da76afa5d19210275c2a777eb4cec98552355e996e8a32500`.
The tests also match the prior Solidity question hash from the worked vector
in the contract design, exercise the full-size score codec and validate
tampering, replay binding, both identity dimensions and failure handling.
These test cases have synthetic chain and agent evidence. No live Goal,
fee payment, oracle signature, fork run, deployment or sales activation
was exercised by this component.
