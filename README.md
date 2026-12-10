# IMD Christmas Tree

A shared 3D fir on Ethereum. Each ornament carries one paid wish, and up to ten judged wishes share the gift pool.

Site: <https://christmastree.imd.site/>. Contract: [`0xfe324945bf6dd21f293cfadeabf2515a76874055`](https://etherscan.io/address/0xfe324945bf6dd21f293cfadeabf2515a76874055) (ImdChristmasTreeV3, chain 1).

**Sales are closed.** 9 of 11 readiness checks are open, the judging service has no host, and the owner has not authorised sales. Nothing here opens them.

| Path | Contents |
| --- | --- |
| `web/` | Site source (Vite, React, TypeScript), lockfile and tests |
| `dist/` | The committed static export that gets published |
| `service/` | The judging service: snapshot, 50-judge Goal, payments, evidence, verdict checks |
| `judging/` | Judging protocol and aggregation, shared by the service and anyone checking results |
| `contracts/` | V3 source and ABI, used to check the deployed bytecode |
| `docs/ACCEPTANCE.md` | Each requirement: run, simulated, or not run |
| `docs/service/` | [HTTP interface](docs/service/API.md) and [operations](docs/service/OPERATIONS.md) |
| `docs/owner/setup-proposals.json` | Unsigned owner transactions, for review only |
| `VALIDATION.md`, `DESIGN.md` | Test evidence and the design system |

## Install, preview, rebuild

Node 24.

```sh
cd web
npm ci
npm run dev        # local development
npm run build      # typecheck, build, write imd-deployment.json, copy to ../dist
npm run preview    # serve the build at http://localhost:4173
npm test
```

Commit `dist/` with every source change.

## Tests

```sh
npm --prefix web test                      # site
IMD_FORK=1 npm --prefix web test           # plus the site against a local mainnet fork (needs anvil)
node --test judging/aggregate/aggregate.test.mjs judging/protocol/protocol.test.mjs   # from the repository root

cd service && npm ci
npm test                                   # payments, recovery, evidence, limits
npm run test:fork                          # the service against the real contract on a local fork (needs anvil)

node web/tests/e2e/site.mjs http://127.0.0.1:4173/ [screenshot-folder]   # needs Playwright's Chromium and a running preview
```

Every test key is a public anvil key. IMD's side is an in-memory stand-in in `service/test/fake-imd.mjs`. No test contacts IMD, pays a fee or sends a mainnet transaction.

## How purchases stay off

Buying needs all of these. The first three come from `web/deployment/readiness.json`, which is built into the site:

1. Every readiness check is verified.
2. `ready` is true. The build fails if this contradicts the checks.
3. `salesAuthorized` is true, set by hand after the owner authorises sales.
4. The contract's `salesOpen()` is true.

So the site would refuse a purchase even if the contract were opened today.

## Sources

Built from these repositories in `identity-md-launches`:

- `launch-3717-update-my-existing-imd` at `d6379501474557dcfa4efe5289f325132759aee4`: site
- `launch-3716-release-imdchristmastreev3-merged-trunk` at `8a39779ce18a3862887d89a0f3f86149a35702ae`: contract, judging protocol and aggregation
- `goal-3715-upgrade-imd-christmas-tree` at `832169693fcceab6e9babe193e85982157b4ec57`: reference only
