// Contract reads at a confirmed block, transactions reported from their receipts, and the
// switch-or-add-chain flow. Everything takes the Runtime loaded from imd-deployment.json.
import {
  createPublicClient, fallback, http, parseEventLogs,
  type Address, type Hash, type Hex, type PublicClient, type TransactionReceipt, type WalletClient,
} from "viem";
import { CONFIRMATIONS, PAGE_SIZE, type Runtime } from "./config";
import { formatEth, ZERO } from "./lib";
import { canDispatch } from "./release";

export function makePublicClient(rt: Runtime): PublicClient {
  return createPublicClient({
    chain: rt.chain,
    transport: fallback(rt.rpcUrls.map((u) => http(u, { batch: true, retryCount: 2, timeout: 12_000 })), { retryCount: 1 }),
  }) as PublicClient;
}

export interface Ornament { owner: Address; kind: number; color: number; slot: number; wish: string; wishId: number }
export interface Wish { id: number; author: Address; slot: number; wish: string }
export interface Attempt { id: number; starter: Address; startedAt: bigint; boundAt: bigint; goalId: Hex; status: number }
export interface TreeState {
  blockNumber: bigint;
  blockHash: Hash;
  blockTime: bigint;
  owner: Address; feeBeneficiary: Address;
  salesOpened: boolean; salesOpen: boolean; settled: boolean; deadline: bigint;
  oracleSigner: Address; rulesHash: Hash; minPanelSize: number; minQuorum: number; minAgreed: number;
  giftPool: bigint; totalGiftContributed: bigint; totalClaimable: bigint;
  /** The contract's ETH balance at the same block as giftPool and totalClaimable. */
  balance: bigint;
  prices: readonly bigint[]; ornamentCount: bigint; wishCount: bigint; winnerCount: bigint;
  attemptCount: bigint; activeAttempt: bigint; attempts: Attempt[];
  /** Winning wish IDs recorded by a verified settlement, sorted ascending; empty until settled. */
  winners: number[];
  /** Gift pool credited by the Settled event, or null when not settled or the log read failed. */
  settledAmount: bigint | null;
  settledAmountError: boolean;
  ornaments: Ornament[];
  wishes: Wish[];
}
export interface AccountState { balance: bigint; claimable: bigint; slots: number[] }

type Reader = <T>(fn: string, args?: readonly unknown[]) => Promise<T>;
const reader = (client: PublicClient, rt: Runtime, blockNumber: bigint): Reader =>
  (fn, args = []) => client.readContract({ address: rt.address, abi: rt.abi, functionName: fn, args, blockNumber } as never) as never;

/** The confirmed block every read in one refresh uses. */
export async function confirmedBlock(client: PublicClient) {
  const head = await client.getBlockNumber({ cacheTime: 0 });
  const block = await client.getBlock({ blockNumber: head > CONFIRMATIONS ? head - CONFIRMATIONS : head });
  return { number: block.number!, hash: block.hash!, timestamp: block.timestamp };
}

export async function pageAll<T>(read: Reader, fn: string, total: bigint): Promise<T[]> {
  const out: T[] = [];
  for (let start = 0n; start < total; start += PAGE_SIZE) {
    const page = await read<T[]>(fn, [start, PAGE_SIZE]);
    out.push(...page);
    if (page.length === 0) break;
  }
  if (BigInt(out.length) !== total) throw new Error(`Expected ${total} entries from ${fn}, read ${out.length}.`);
  return out;
}

/**
 * Everything the page shows, read at one confirmed block. Any failed read rejects the whole refresh,
 * so the page shows "unavailable" rather than a partial state or a zero.
 */
export async function readTree(client: PublicClient, rt: Runtime): Promise<TreeState> {
  const blk = await confirmedBlock(client);
  const r = reader(client, rt, blk.number);
  const [owner, feeBeneficiary, salesOpened, salesOpen, settled, deadline, oracleSigner, rulesHash,
    minPanelSize, minQuorum, minAgreed, giftPool, totalGiftContributed, totalClaimable, prices,
    ornamentCount, wishCount, winnerCount, attemptCount, activeAttempt, winners] = await Promise.all([
    r<Address>("owner"), r<Address>("feeBeneficiary"), r<boolean>("salesOpened"), r<boolean>("salesOpen"),
    r<boolean>("settled"), r<bigint>("deadline"), r<Address>("oracleSigner"), r<Hash>("rulesHash"),
    r<number>("minPanelSize"), r<number>("minQuorum"), r<number>("minAgreed"),
    r<bigint>("giftPool"), r<bigint>("totalGiftContributed"), r<bigint>("totalClaimable"), r<readonly bigint[]>("prices"),
    r<bigint>("ornamentCount"), r<bigint>("wishCount"), r<bigint>("winnerCount"), r<bigint>("attemptCount"),
    r<bigint>("activeAttempt"), r<readonly bigint[]>("winners"),
  ]);
  const balance = await client.getBalance({ address: rt.address, blockNumber: blk.number });
  const attempts = await Promise.all(Array.from({ length: Number(attemptCount) }, async (_, i) => {
    const a = await r<readonly [Address, bigint, bigint, Hex, number]>("attempts", [BigInt(i + 1)]);
    return { id: i + 1, starter: a[0], startedAt: BigInt(a[1]), boundAt: BigInt(a[2]), goalId: a[3], status: Number(a[4]) };
  }));
  const raw = await pageAll<Ornament>(r, "ornamentsPage", ornamentCount);
  const ornaments = raw.map((o) => ({ owner: o.owner, kind: Number(o.kind), color: Number(o.color), slot: Number(o.slot), wish: o.wish, wishId: Number(o.wishId) }));
  const rawWishes = await pageAll<Wish>(r, "wishesPage", wishCount);
  const wishes = rawWishes.map((w) => ({ id: Number(w.id), author: w.author, slot: Number(w.slot), wish: w.wish }));
  let settledAmount: bigint | null = null, settledAmountError = false;
  if (settled) {
    try {
      const logs = await client.getContractEvents({ address: rt.address, abi: rt.abi, eventName: "Settled", fromBlock: BigInt(rt.manifest.deployBlock), toBlock: blk.number } as never);
      const last = (logs as unknown as { args: { amount: bigint } }[]).at(-1);
      settledAmount = last ? last.args.amount : null;
      settledAmountError = !last;
    } catch { settledAmountError = true; }
  }
  return {
    blockNumber: blk.number, blockHash: blk.hash, blockTime: blk.timestamp,
    owner, feeBeneficiary, salesOpened, salesOpen, settled, deadline, oracleSigner, rulesHash,
    minPanelSize: Number(minPanelSize), minQuorum: Number(minQuorum), minAgreed: Number(minAgreed),
    giftPool, totalGiftContributed, totalClaimable, balance, prices, ornamentCount, wishCount, winnerCount,
    attemptCount, activeAttempt, attempts, winners: winners.map(Number), settledAmount, settledAmountError, ornaments, wishes,
  };
}

export async function readAccount(client: PublicClient, rt: Runtime, account: Address, blockNumber: bigint): Promise<AccountState> {
  const r = reader(client, rt, blockNumber);
  const [balance, claimable, slots] = await Promise.all([
    client.getBalance({ address: account, blockNumber }),
    r<bigint>("claimable", [account]), r<readonly number[]>("slotsOf", [account]),
  ]);
  return { balance, claimable, slots: slots.map(Number) };
}

/** Winner rows from a settled state: wish, author and the share the contract credited (largest-remainder to the smallest IDs). */
export function winnerRows(t: Pick<TreeState, "winners" | "wishes" | "settled">, settledAmount: bigint | null) {
  if (!t.settled) return [];
  const k = BigInt(t.winners.length);
  return t.winners.map((id, i) => {
    const w = t.wishes[id - 1];
    const share = settledAmount == null || k === 0n ? null : settledAmount / k + (BigInt(i) < settledAmount % k ? 1n : 0n);
    return { id, author: w?.author, slot: w?.slot, wish: w?.wish ?? "", share };
  });
}

/** Judging phase, from confirmed state only. */
export type Phase =
  | "terms-pending" | "ready-to-open" | "sales-open" | "awaiting-start" | "no-wishes" | "awaiting-bind"
  | "bind-expired" | "awaiting-verdict" | "settled";
export function judgingPhase(t: Pick<TreeState, "salesOpened" | "oracleSigner" | "blockTime" | "deadline" | "settled" | "activeAttempt" | "attempts" | "wishCount">): Phase {
  if (t.settled) return "settled";
  const after = t.blockTime >= t.deadline;
  if (!after) {
    if (t.salesOpened) return "sales-open";
    return t.oracleSigner === ZERO ? "terms-pending" : "ready-to-open";
  }
  if (t.wishCount === 0n) return "no-wishes";
  if (t.activeAttempt === 0n) return "awaiting-start";
  const a = t.attempts[Number(t.activeAttempt) - 1];
  if (a && /^0x0+$/.test(a.goalId)) return t.blockTime >= a.startedAt + 3600n ? "bind-expired" : "awaiting-bind";
  return "awaiting-verdict";
}

// ---------------------------------------------------------------- transactions

export type TxPhase =
  | { phase: "simulating"; label: string }
  | { phase: "signing"; label: string }
  | { phase: "pending"; label: string; hash: Hash }
  | { phase: "replaced"; label: string; hash: Hash; reason: string }
  | { phase: "done"; label: string; hash: Hash; block: bigint; summary: string[] }
  | { phase: "reverted"; label: string; hash: Hash; block: bigint }
  /** The wallet replaced the transaction with a cancellation (or a different call) that was mined: the action did not happen. */
  | { phase: "cancelled"; label: string; hash: Hash; block: bigint; message: string }
  | { phase: "error"; label: string; message: string };

export interface TxRequest { label: string; functionName: string; args?: readonly unknown[]; value?: bigint }

/**
 * Simulate (to show a revert reason before signing), ask the wallet to sign, wait for the receipt,
 * and describe the outcome from the contract's events in that receipt. The simulation's return
 * value is never reported as the outcome.
 */
export async function sendTx(
  client: PublicClient, wallet: WalletClient, rt: Runtime, req: TxRequest, onPhase: (p: TxPhase) => void,
  canSign: () => boolean = () => true,
): Promise<TransactionReceipt | null> {
  if (!canDispatch(req.functionName, false, rt.manifest.release)) throw new Error("This site does not send that transaction.");
  const account = wallet.account!;
  onPhase({ phase: "simulating", label: req.label });
  const { request } = await client.simulateContract({
    address: rt.address, abi: rt.abi, functionName: req.functionName, args: req.args ?? [], value: req.value, account, chain: rt.chain,
  } as never);
  if (!canSign()) throw new Error("The wallet or network changed. Review the transaction again.");
  onPhase({ phase: "signing", label: req.label });
  const hash = await wallet.writeContract(request as never);
  onPhase({ phase: "pending", label: req.label, hash });
  return watchTx(client, rt, { hash, label: req.label, functionName: req.functionName }, onPhase);
}

export interface WatchedTx { hash: Hash; label: string; functionName: string; reason?: string }

/** What a mined cancellation or different replacement means for this action, in plain words. */
export function cancelledMessage(functionName: string, reason: string) {
  const what = reason === "cancelled" ? "cancelled in your wallet" : "replaced in your wallet by a different transaction";
  switch (functionName) {
    case "buy": return `Purchase ${what}. No ornament was bought.`;
    case "claim": return `Claim ${what}. Nothing was sent.`;
    default: return `Transaction ${what}. This action was not done.`;
  }
}

/**
 * Wait for a sent transaction's receipt and report it. A speed-up (viem reason "repriced": same call,
 * new fee) still completes the action; a mined cancellation ("cancelled") or a different call in the
 * same nonce ("replaced") ends as "cancelled" with the replacement's receipt, never as done. Used for
 * new transactions and for one resumed after a reload.
 */
export async function watchTx(
  client: PublicClient, rt: Runtime, tx: WatchedTx, onPhase: (p: TxPhase) => void,
): Promise<TransactionReceipt> {
  let replacedBy = tx.reason ? { hash: tx.hash, reason: tx.reason } : undefined;
  const receipt = await client.waitForTransactionReceipt({
    hash: tx.hash, confirmations: 1, timeout: 15 * 60_000,
    onReplaced: (rep) => {
      // Speeding up a known cancellation or a different call cannot revive the original action.
      const reason = replacedBy && replacedBy.reason !== "repriced" ? replacedBy.reason : rep.reason;
      replacedBy = { hash: rep.transaction.hash, reason };
      onPhase({ phase: "replaced", label: tx.label, ...replacedBy });
    },
  });
  const rep = replacedBy;
  const finalHash = receipt.transactionHash ?? rep?.hash ?? tx.hash;
  if (rep && rep.reason !== "repriced") {
    onPhase({ phase: "cancelled", label: tx.label, hash: finalHash, block: receipt.blockNumber, message: cancelledMessage(tx.functionName, rep.reason) });
    return receipt;
  }
  if (receipt.status !== "success") {
    onPhase({ phase: "reverted", label: tx.label, hash: finalHash, block: receipt.blockNumber });
    return receipt;
  }
  onPhase({ phase: "done", label: tx.label, hash: finalHash, block: receipt.blockNumber, summary: summarizeReceipt(rt, receipt) });
  return receipt;
}

const KIND_NAMES = ["", "bauble", "snowflake", "bell", "gift", "Pepe", "light string", "star"];

/** Human sentences for this contract's events in a receipt. */
export function summarizeReceipt(rt: Runtime, receipt: Pick<TransactionReceipt, "logs">): string[] {
  const logs = parseEventLogs({ abi: rt.abi, logs: receipt.logs.filter((l) => l.address.toLowerCase() === rt.address.toLowerCase()) });
  const out: string[] = [];
  for (const l of logs as unknown as { eventName: string; args: Record<string, unknown> }[]) {
    const a = l.args;
    switch (l.eventName) {
      case "OrnamentBought":
        out.push(`Slot ${a.slot} now holds your ${KIND_NAMES[Number(a.kind)] ?? "ornament"}.${a.referrer && a.referrer !== ZERO ? ` Referrer ${String(a.referrer).slice(0, 10)}… was credited 25%.` : " No referrer was credited; 85% went to gifts."}`);
        break;
      case "WishSubmitted": out.push(`Your paid wish was recorded as wish #${a.wishId}.`); break;
      case "Claimed": out.push(`${formatEth(a.amount as bigint, 18)} was sent to your wallet.`); break;
      case "AttemptStarted": out.push(`Judging attempt #${a.attempt} started. Bind its Goal within one hour.`); break;
      case "GoalBound": out.push(`Goal ${String(a.goalId)} bound to attempt #${a.attempt}.`); break;
      case "AttemptVoided": out.push(`Attempt #${a.attempt} was voided. The gift pool stays reserved for a new attempt.`); break;
      case "Settled": out.push(`The gift pool of ${formatEth(a.amount as bigint, 18)} was credited in equal shares to ${(a.wishIds as unknown[]).length} winning wishes.`); break;
      case "SalesOpened": out.push("Sales opened."); break;
      case "JudgingTermsSet": out.push("Judging terms saved."); break;
      default: out.push(`${l.eventName} emitted.`);
    }
  }
  if (out.length === 0) out.push("The transaction succeeded but the contract emitted no event. The state below was read again.");
  return out;
}

// ---------------------------------------------------------------- network switching

export interface Eip1193 { request(args: { method: string; params?: unknown[] }): Promise<unknown> }

/** wallet_switchEthereumChain; on 4902 or an unknown-chain error, wallet_addEthereumChain then switch again. */
export async function switchToChain(provider: Eip1193, rt: Runtime) {
  const chainId = `0x${rt.chain.id.toString(16)}`;
  try {
    await provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId }] });
  } catch (e) {
    const err = e as { code?: number; data?: { originalError?: { code?: number } }; message?: string };
    const code = err.code ?? err.data?.originalError?.code;
    const unknown = code === 4902 || /unrecognized|unknown chain|not been added|4902/i.test(err.message ?? "");
    if (!unknown || !rt.walletAddChain) throw e;
    await provider.request({ method: "wallet_addEthereumChain", params: [rt.walletAddChain] });
    await provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId }] });
  }
}

// ---------------------------------------------------------------- referrals

// Referral earnings (eth_getLogs over provider-limited ranges) live in ./referrals.ts.

export type RefCheck =
  | { status: "eligible"; owned: number; block: bigint }
  | { status: "self" }
  | { status: "no-ornament"; block: bigint }
  | { status: "error"; message: string };

/**
 * The contract credits a referrer only when it is not the buyer and already owns an ornament
 * (ownedSlots[referrer].length != 0); otherwise the 25% goes to gifts. Same test, read at the
 * confirmed block (or latest, for the recheck right before signing).
 */
export async function checkReferrer(client: PublicClient, rt: Runtime, ref: Address, buyer?: Address, blockNumber?: bigint): Promise<RefCheck> {
  if (buyer && buyer.toLowerCase() === ref.toLowerCase()) return { status: "self" };
  try {
    const block = blockNumber ?? (await client.getBlockNumber({ cacheTime: 0 }));
    const owned = (await client.readContract({ address: rt.address, abi: rt.abi, functionName: "slotsOf", args: [ref], blockNumber: block } as never)) as readonly number[];
    return owned.length > 0 ? { status: "eligible", owned: owned.length, block } : { status: "no-ornament", block };
  } catch (e) {
    return { status: "error", message: e instanceof Error ? e.message.split("\n")[0] : String(e) };
  }
}
