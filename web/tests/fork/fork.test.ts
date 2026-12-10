// Purchase -> paid-wish indexing -> settlement -> claim on a LOCAL anvil fork of Ethereum mainnet,
// driven through the site's own chain code (readTree, readAccount, checkReferrer, sendTx, summaries).
// Opt-in: IMD_FORK=1 npx vitest run tests/fork. Needs `anvil` on PATH and a mainnet RPC
// (IMD_MAINNET_RPC, default PublicNode). No real funds: the owner is impersonated on the fork only,
// and the oracle signer is anvil's well-known local test key, which never touches mainnet.
import { spawn, type ChildProcess } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createPublicClient, createTestClient, createWalletClient, encodeAbiParameters, http, keccak256, parseEther, toHex,
  type Abi, type Address, type Hex, type PublicClient, type WalletClient,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { mainnet } from "viem/chains";
import abiJson from "../../public/abi/ImdChristmasTreeV3.json";
import manifest from "../../deployment/mainnet.json";
import { checkReferrer, judgingPhase, readAccount, readTree, sendTx, winnerRows, type TxPhase } from "../../src/chain";
import { refSplit } from "../../src/ui/refsplit";
import { explainError } from "../../src/lib";
import type { Runtime } from "../../src/config";

const RUN = process.env.IMD_FORK === "1";
const PORT = 8547, URL_ = `http://127.0.0.1:${PORT}`;
const abi = abiJson as Abi;
const ADDRESS = manifest.contracts[0].address as Address;
const OWNER = manifest.expectedOwner as Address;
// anvil's default accounts (local test keys, public knowledge, fork-only)
const KEYS = [
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
  "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a",
  "0x2a871d0798f97d79848a013d4936a73bf4cc922c825d33c1cf7073dff6d409c6",
] as const;
const SIGNER_KEY = "0x2a871d0798f97d79848a013d4936a73bf4cc922c825d33c1cf7073dff6d409c6" as const; // anvil #3, signer only
const [alice, bob, carol] = KEYS.slice(0, 3).map((k) => privateKeyToAccount(k));
const signer = privateKeyToAccount(SIGNER_KEY);

const chain = { ...mainnet, rpcUrls: { default: { http: [URL_] } } };
const rt: Runtime = {
  manifest: { ...(manifest as Record<string, unknown>), version: 1, assets: [],
    // TEST ONLY: the shipped record is closed; a fork needs a pretend-open one to exercise buying
    release: { releasedAt: "TEST", checkedAt: "TEST", block: null, ready: true, salesAuthorized: true, serviceUrl: null, gates: [{ id: "test", label: "TEST", status: "verified", evidence: null, missing: null }] } } as never, chain, address: ADDRESS, abi, explorer: "https://etherscan.io", rpcUrls: [URL_],
};
let anvil: ChildProcess;
let client: PublicClient;
const test = createTestClient({ chain, mode: "anvil", transport: http(URL_) });
const wallet = (acct: typeof alice): WalletClient => createWalletClient({ account: acct, chain, transport: http(URL_) });
const ownerWallet = createWalletClient({ account: OWNER, chain, transport: http(URL_) });
const phasesOf = async (w: WalletClient, req: Parameters<typeof sendTx>[3]) => {
  const seen: TxPhase[] = [];
  const receipt = await sendTx(client, w, rt, req, (p) => seen.push(p));
  return { seen, receipt };
};
const mine = async (secs?: bigint) => { if (secs) await test.increaseTime({ seconds: Number(secs) }); await test.mine({ blocks: 3 }); };

describe.skipIf(!RUN)("mainnet fork: paid wishes, settlement, claims", () => {
  beforeAll(async () => {
    const rpc = process.env.IMD_MAINNET_RPC ?? "https://ethereum-rpc.publicnode.com";
    anvil = spawn("anvil", ["--fork-url", rpc, "--port", String(PORT), "--chain-id", "1", "--silent"], { stdio: "ignore" });
    client = createPublicClient({ chain, transport: http(URL_) }) as PublicClient;
    for (let i = 0; i < 120; i++) { try { await client.getBlockNumber({ cacheTime: 0 }); break; } catch { await new Promise((r) => setTimeout(r, 500)); } }
    for (const a of [alice, bob, carol]) await test.setBalance({ address: a.address, value: parseEther("10") });
    await test.setBalance({ address: OWNER, value: parseEther("1") });
    await test.impersonateAccount({ address: OWNER });
  }, 90_000);
  afterAll(() => { anvil?.kill(); });

  it("reads the deployed, closed contract exactly as mainnet has it", async () => {
    const t = await readTree(client, rt);
    expect(t.owner.toLowerCase()).toBe(OWNER.toLowerCase());
    expect(t.feeBeneficiary.toLowerCase()).toBe(OWNER.toLowerCase());
    expect(t.salesOpen).toBe(false);
    expect(judgingPhase(t)).toBe("terms-pending");
    // a purchase now fails in simulation with the contract's own reason, before any signature
    await expect(phasesOf(wallet(alice), { label: "Buy", functionName: "buy", args: [1, 1, 0xc8102e, "hi", "0x0000000000000000000000000000000000000000"], value: parseEther("0.001") }))
      .rejects.toSatisfy((e) => /Sales are not open/.test(explainError(e)));
  }, 60_000);

  it("indexes every purchase as its own paid wish, with direct referral credit", async () => {
    // fork-only setup by the impersonated owner: test signer, 50/50/50 terms, open sales
    await ownerWallet.writeContract({ address: ADDRESS, abi, functionName: "setJudgingTerms", args: [signer.address, 50, 50, 50, "Fork test question", []], chain, account: OWNER });
    await ownerWallet.writeContract({ address: ADDRESS, abi, functionName: "openSales", args: [], chain, account: OWNER });
    await mine();
    const Z = "0x0000000000000000000000000000000000000000";
    const a = await phasesOf(wallet(alice), { label: "Buy bauble", functionName: "buy", args: [10, 1, 0xc8102e, "Peace for all", Z], value: parseEther("0.001") });
    expect(a.seen.map((p) => p.phase)).toEqual(["simulating", "signing", "pending", "done"]);
    const done = a.seen.at(-1) as Extract<TxPhase, { phase: "done" }>;
    expect(done.summary.join(" ")).toMatch(/recorded as wish #1/);
    await mine();
    // bob names alice (eligible: she owns an ornament) -> 25% to alice
    expect(refSplit(alice.address, await checkReferrer(client, rt, alice.address, bob.address), false).gift).toBe(60);
    await phasesOf(wallet(bob), { label: "Buy star", functionName: "buy", args: [20, 7, 0xe9b949, "Warm homes", alice.address], value: parseEther("0.02") });
    // carol names herself-ineligible address (no ornament) -> contract drops the referrer, 85% to gifts
    expect((await checkReferrer(client, rt, carol.address, bob.address)).status).toBe("no-ornament");
    await phasesOf(wallet(carol), { label: "Buy bell", functionName: "buy", args: [30, 3, 0x1f8a5f, "Clean rivers", carol.address], value: parseEther("0.003") });
    // alice buys again: a second, separate entry
    await phasesOf(wallet(alice), { label: "Buy gift", functionName: "buy", args: [40, 4, 0x1f5fbf, "Second wish", Z], value: parseEther("0.005") });
    await mine();
    const t = await readTree(client, rt);
    expect(t.wishCount).toBe(4n);
    expect(t.wishes.map((w) => [w.id, w.author.toLowerCase(), w.slot])).toEqual([
      [1, alice.address.toLowerCase(), 10], [2, bob.address.toLowerCase(), 20], [3, carol.address.toLowerCase(), 30], [4, alice.address.toLowerCase(), 40]]);
    expect(t.ornaments.map((o) => o.wishId)).toEqual([1, 2, 3, 4]);
    // gifts: 0.001*.85 + 0.02*.60 + 0.003*.85 + 0.005*.85
    expect(t.giftPool).toBe(parseEther("0.00085") + parseEther("0.012") + parseEther("0.00255") + parseEther("0.00425"));
    expect((await readAccount(client, rt, alice.address, t.blockNumber)).claimable).toBe(parseEther("0.005"));
    expect(t.balance).toBe(t.giftPool + t.totalClaimable);
    expect(t.winnerCount).toBe(4n);
  }, 120_000);

  it("settles a signed verdict after the cutoff and pays aggregated wallet claims", async () => {
    const before = await readTree(client, rt);
    await test.setNextBlockTimestamp({ timestamp: before.deadline + 10n });
    await mine();
    // a buy after the cutoff fails
    await expect(phasesOf(wallet(bob), { label: "Late", functionName: "buy", args: [50, 1, 1, "late", "0x0000000000000000000000000000000000000000"], value: parseEther("0.001") })).rejects.toBeTruthy();
    expect(judgingPhase(await readTree(client, rt))).toBe("awaiting-start");
    // the owner flow the Owner panel offers, sent through sendTx from the impersonated owner
    const ow = ownerWallet as WalletClient;
    await phasesOf(ow, { label: "Start", functionName: "startAttempt" });
    await mine();
    expect(judgingPhase(await readTree(client, rt))).toBe("awaiting-bind");
    const goal = "0x0123abcd00004000800000000000000f" as Hex;
    await phasesOf(ow, { label: "Bind", functionName: "bindGoal", args: [goal] });
    await mine(5n);
    const t = await readTree(client, rt);
    expect(judgingPhase(t)).toBe("awaiting-verdict");
    // build and sign the attestation with the fork-only test signer
    const head = await client.getBlockNumber({ cacheTime: 0 });
    const fromBlock = head - 2n, toBlock = head - 1n;
    const doc = await client.readContract({ address: ADDRESS, abi, functionName: "questionDocument", args: [fromBlock, toBlock] }) as string;
    const ids = [4n, 1n, 3n, 2n];
    const answer = encodeAbiParameters([{ type: "bytes32[]" }], [ids.map((i) => toHex(i, { size: 32 }))]);
    const blk = await client.getBlock();
    const att = { requestId: keccak256(toHex("fork-request")), chainId: 1n, questionHash: keccak256(toHex(doc)), answerType: 5, answer, figure: 0n,
      fromBlock, toBlock, blockHash: (await client.getBlock({ blockNumber: toBlock })).hash!, panelJobId: keccak256(toHex("job")),
      panelSize: 50, quorum: 50, agreed: 50, issuedAt: blk.timestamp, expiresAt: blk.timestamp + 3600n };
    const digest = await client.readContract({ address: ADDRESS, abi, functionName: "attestationDigest", args: [att] }) as Hex;
    const sig = await signer.sign({ hash: digest });
    await wallet(carol).writeContract({ address: ADDRESS, abi, functionName: "settle", args: [att, sig], chain, account: carol });
    await mine();
    const s = await readTree(client, rt);
    expect(s.settled).toBe(true);
    expect(s.winners).toEqual([1, 2, 3, 4]);
    expect(s.settledAmount).toBe(t.giftPool);
    const rows = winnerRows(s, s.settledAmount);
    expect(rows.reduce((x, r) => x + (r.share ?? 0n), 0n)).toBe(t.giftPool);
    // alice holds two winning wishes plus her referral credit, claimed together in one transaction
    const aliceAcct = await readAccount(client, rt, alice.address, s.blockNumber);
    expect(aliceAcct.claimable).toBe(parseEther("0.005") + rows[0].share! + rows[3].share!);
    const c = await phasesOf(wallet(alice), { label: "Claim", functionName: "claim" });
    expect(c.seen.at(-1)?.phase).toBe("done");
    await mine();
    expect((await readAccount(client, rt, alice.address, await client.getBlockNumber({ cacheTime: 0 }))).claimable).toBe(0n);
    // claiming again fails in simulation with a plain reason
    await expect(phasesOf(wallet(alice), { label: "Claim", functionName: "claim" })).rejects.toSatisfy((e) => /nothing to claim/i.test(explainError(e)));
  }, 120_000);
});
