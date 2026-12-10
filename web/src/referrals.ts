// Referral earnings from OrnamentBought logs, read over public RPCs that each limit eth_getLogs
// differently (observed 2026-12-09, see docs/frontend-validation.md):
//   PublicNode  answers "pruned history unavailable" (code 4444) for the deployment-era blocks;
//   ethpandaops refuses ranges over 30,000 blocks (-32012, details.maxAllowedRange);
//   Sentio      answers HTTP 429 "public eth_getLogs is limited to 1000 blocks".
// So the scan asks each provider for at most its known range, halves (or adopts the stated limit)
// on a range refusal, moves to the next provider on pruned history, retries 429/5xx/timeouts with
// bounded backoff, and fails loudly when every provider fails a range: a range is never skipped
// and a partial sum is never reported as a total. Confirmed progress is cached per
// chain/contract/wallet, re-checked against the block hash for reorgs, and logs are deduplicated.

/** Block the V3 contract was deployed in on Ethereum mainnet (tx 0x49659ddd…); referral logs are read from here. */
export const DEPLOY_BLOCK = 26599026n;
/** keccak256("OrnamentBought(uint16,address,uint8,uint24,string,address)"); referrer is the third indexed topic. */
export const ORNAMENT_BOUGHT_TOPIC = "0x9c0ed359659dac26abcbf7b6cf9fc92e9d38f7e66c84faabeb9c5b7a653665e5";
/** Blocks re-read below an unverified checkpoint so a reorg there cannot leave stale logs behind. */
export const REORG_WINDOW = 64n;
const CACHE_PREFIX = "imd-ref-earnings-v3-mainnet";

export interface RpcLog {
  address: string; topics: string[]; data: string; blockNumber: string; blockHash: string;
  transactionHash: string; logIndex: string; removed?: boolean;
}
export type RpcFn = (url: string, method: string, params: unknown[], signal: AbortSignal) => Promise<unknown>;

export class RpcError extends Error {
  constructor(message: string, readonly status: number, readonly code?: number, readonly data?: unknown) { super(message); this.name = "RpcError"; }
}

/** A JSON-RPC POST over fetch; HTTP and JSON-RPC errors both throw RpcError with status and code. */
export const fetchRpc = (fetcher: typeof fetch = (...a) => fetch(...a)): RpcFn => async (url, method, params, signal) => {
  const res = await fetcher(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), signal });
  const text = await res.text();
  let body: { result?: unknown; error?: { code?: number; message?: string; data?: unknown }; message?: string; code?: number } | null = null;
  try { body = JSON.parse(text); } catch { /* not JSON */ }
  if (!res.ok) throw new RpcError(body?.error?.message ?? body?.message ?? (text.slice(0, 160) || `HTTP ${res.status}`), res.status, body?.error?.code ?? body?.code, body?.error?.data);
  if (!body) throw new RpcError("The provider answered with something other than JSON.", res.status);
  if (body.error) throw new RpcError(body.error.message ?? "JSON-RPC error", res.status, body.error.code, body.error.data);
  return body.result;
};

export type FailureKind = "range" | "pruned" | "rate" | "transient";

/** Sort a provider failure into what the scan should do next. */
export function classify(e: unknown): { kind: FailureKind; limit?: bigint } {
  const err = e as { message?: string; status?: number; code?: number; data?: { details?: { maxAllowedRange?: number } }; name?: string };
  const msg = String(err?.message ?? e);
  if (/beyond current head|header not found for block|unknown block/i.test(msg)) return { kind: "transient" };
  const stated = err?.data?.details?.maxAllowedRange ?? Number(/limited to (\d+) blocks?/i.exec(msg)?.[1] ?? /(\d+) block range/i.exec(msg)?.[1] ?? /max(?:imum)? (?:block )?range (?:is |of )?(\d+)/i.exec(msg)?.[1] ?? NaN);
  if (/limited to \d+ blocks|max(imum)? allowed range|exceed(s|ed)? .*range|range .*(too (large|wide|big)|exceed|limit)|block range|too many (results|logs|blocks)|query returned more than|response size|log response size/i.test(msg))
    return { kind: "range", limit: Number.isFinite(stated) && stated > 0 ? BigInt(stated) : undefined };
  if (err?.code === 4444 || /pruned|missing trie|history (is )?(unavailable|not available)|archive|ancient|state (is )?not available/i.test(msg)) return { kind: "pruned" };
  if (err?.status === 429 || /rate.?limit|too many requests|capacity/i.test(msg)) return { kind: "rate" };
  return { kind: "transient" };
}

export interface Provider { url: string; host: string; maxRange: bigint; prunedBelow: bigint }
/** Per-host eth_getLogs limits from the providers' answers; an unknown host gets the strict 1,000. */
export function profileFor(url: string): Provider {
  let host = url;
  try { host = new URL(url).host; } catch { /* keep as given */ }
  const maxRange = /sentio\.xyz$/.test(host) ? 1000n : /ethpandaops\.io$/.test(host) ? 10_000n : /publicnode\.com$/.test(host) ? 5000n : /drpc\.org$/.test(host) ? 10_000n : 1000n;
  return { url, host, maxRange, prunedBelow: 0n };
}
/** Learned limits survive between scans in this page, so a second scan does not rediscover them. */
const learned = new Map<string, Provider>();
export const resetLearnedProviders = () => learned.clear();
const providerFor = (url: string) => { let p = learned.get(url); if (!p) { p = profileFor(url); learned.set(url, p); } return p; };

export interface CachedLog { id: string; block: string; kind: number }
/** A completed scan whose target block hash was re-checked as canonical: the last verified total. */
export interface VerifiedPoint { block: string; hash: string; logs: CachedLog[] }
export interface Checkpoint {
  /** Every block up to here has been read (logs below are complete). */
  scannedTo: string;
  /** Hash of block scannedTo when it was the confirmed target, else null (a mid-scan checkpoint). */
  hash: string | null;
  logs: CachedLog[];
  /**
   * The last complete verified scan, kept apart from the resumable progress above so a failure
   * part-way through a later scan (or a reload after it) never loses it.
   */
  verified?: VerifiedPoint | null;
}
export interface Store { get(key: string): string | null; set(key: string, value: string): void; remove(key: string): void }
export const localStore = (): Store => ({
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* full or blocked: keep going without a cache */ } },
  remove: (k) => { try { localStorage.removeItem(k); } catch { /* ignore */ } },
});
export const cacheKey = (chainId: number, contract: string, wallet: string) => `${CACHE_PREFIX}:${chainId}:${contract.toLowerCase()}:${wallet.toLowerCase()}`;

export function loadCheckpoint(store: Store, key: string): Checkpoint | null {
  const raw = store.get(key);
  if (!raw) return null;
  try {
    const c = JSON.parse(raw) as Checkpoint;
    const hashOk = (h: unknown) => typeof h === "string" && /^0x[0-9a-f]{64}$/i.test(h);
    if (!/^\d+$/.test(c.scannedTo) || !Array.isArray(c.logs) || (c.hash != null && !hashOk(c.hash))) throw new Error("bad");
    if (c.verified != null && (!/^\d+$/.test(c.verified.block) || !hashOk(c.verified.hash) || !Array.isArray(c.verified.logs))) throw new Error("bad");
    return c;
  } catch { store.remove(key); return null; }
}

/** The last verified point of a checkpoint (older entries kept it only as a hashed checkpoint). */
export function lastVerified(cp: Checkpoint | null): VerifiedPoint | null {
  if (!cp) return null;
  if (cp.verified) return cp.verified;
  return cp.hash ? { block: cp.scannedTo, hash: cp.hash, logs: cp.logs } : null;
}

export interface Verified { total: bigint; count: number; block: bigint }
/** 25% of the kind's fixed price for each credited purchase at or below `block`. */
export function totalsOf(logs: CachedLog[], prices: readonly bigint[], block: bigint): Verified {
  let total = 0n, count = 0;
  for (const l of logs) {
    if (BigInt(l.block) > block) continue;
    const price = prices[l.kind - 1];
    if (price == null) throw new Error(`A purchase log names unknown kind ${l.kind}; the total is not shown.`);
    total += (price * 25n) / 100n; count++;
  }
  return { total, count, block };
}

export interface Progress { from: bigint; to: bigint; cursor: bigint }
export interface ScanOptions {
  rpcUrls: readonly string[]; contract: string; referrer: string; toBlock: bigint; toHash: string;
  store: Store; key: string; signal: AbortSignal; rpc?: RpcFn;
  onProgress?: (p: Progress) => void; sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  timeoutMs?: number; attempts?: number; deployBlock?: bigint;
}

export class ScanError extends Error {
  constructor(message: string, readonly progress: Progress) { super(message); this.name = "ScanError"; }
}
const abortError = () => Object.assign(new Error("Scan stopped."), { name: "AbortError" });

export const delay = (ms: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
  if (signal.aborted) return reject(abortError());
  const t = setTimeout(() => { signal.removeEventListener("abort", stop); resolve(); }, ms);
  const stop = () => { clearTimeout(t); reject(abortError()); };
  signal.addEventListener("abort", stop, { once: true });
});

const hex = (n: bigint) => `0x${n.toString(16)}`;
const topicOf = (addr: string) => `0x${addr.toLowerCase().replace(/^0x/, "").padStart(64, "0")}`;
const kindOf = (data: string) => Number(BigInt(`0x${data.slice(2, 66) || "0"}`) & 0xffn);

/** One request with its own timeout, cancelled with the scan. */
async function call(rpc: RpcFn, url: string, method: string, params: unknown[], signal: AbortSignal, timeoutMs: number) {
  const ctl = new AbortController();
  const onAbort = () => ctl.abort();
  signal.addEventListener("abort", onAbort, { once: true });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      rpc(url, method, params, ctl.signal),
      new Promise<never>((_, reject) => { timer = setTimeout(() => { ctl.abort(); reject(new RpcError(`Timed out after ${timeoutMs / 1000} s.`, 0)); }, timeoutMs); }),
    ]);
  } finally { clearTimeout(timer); signal.removeEventListener("abort", onAbort); }
}

/**
 * Bring the checkpoint for `key` up to `toBlock` and return the verified referral logs. Throws
 * ScanError (progress kept in the store) when a range cannot be read from any provider.
 */
export async function scanReferralLogs(o: ScanOptions): Promise<{ logs: CachedLog[]; block: bigint; hash: string }> {
  const rpc = o.rpc ?? fetchRpc();
  const sleep = o.sleep ?? delay;
  const timeoutMs = o.timeoutMs ?? 10_000, attempts = o.attempts ?? 3, deploy = o.deployBlock ?? DEPLOY_BLOCK;
  const providers = o.rpcUrls.map(providerFor);
  if (providers.length === 0) throw new ScanError("No RPC is configured.", { from: deploy, to: o.toBlock, cursor: deploy });
  const contract = o.contract.toLowerCase(), refTopic = topicOf(o.referrer);
  const logs = new Map<string, CachedLog>();
  const toHash = o.toHash.toLowerCase();
  /** Block n's hash on one provider: a hash, null when it has no such block, or throws after retries. */
  const hashOn = async (p: Provider, n: bigint): Promise<string | null> => {
    for (let tries = 1; ; tries++) {
      try {
        const b = await call(rpc, p.url, "eth_getBlockByNumber", [hex(n), false], o.signal, timeoutMs) as { hash?: string } | null;
        return b?.hash ? b.hash.toLowerCase() : null;
      } catch (e) {
        if (o.signal.aborted) throw abortError();
        if (tries >= attempts) throw e;
        await sleep(Math.min(8000, 500 * 2 ** (tries - 1)) * (classify(e).kind === "rate" ? 2 : 1), o.signal);
      }
    }
  };
  /**
   * Whether a provider is on the requested branch: its own hash at the target must be toHash. Logs
   * are only accepted from a provider that passed this (a provider on another branch, or one that
   * has not reached the target, can serve logs from an orphaned block), checked once per scan and
   * re-checked for every contributing provider before the scan is promoted to verified.
   */
  const onBranch = new Map<Provider, string | true>();
  const confirm = async (p: Provider): Promise<string | true> => {
    let r = onBranch.get(p);
    if (r === undefined) {
      try {
        const h = await hashOn(p, o.toBlock);
        r = h === toHash ? true : h == null ? `has not reached block ${o.toBlock.toLocaleString("en-US")}` : `is on another branch at block ${o.toBlock.toLocaleString("en-US")}`;
      } catch (e) {
        if (o.signal.aborted) throw abortError();
        r = `block ${o.toBlock.toLocaleString("en-US")} not readable (${(e as Error)?.message?.split("\n")[0] ?? String(e)})`;
      }
      onBranch.set(p, r);
    }
    return r;
  };
  /** Providers whose logs this scan used; each must still be on the target branch at the end. */
  const contributors = new Set<Provider>();
  let cp = loadCheckpoint(o.store, o.key);
  let verified = lastVerified(cp);
  let start = deploy;
  if (cp) {
    for (const l of cp.logs) logs.set(l.id, l);
    const at = BigInt(cp.scannedTo);
    let sameChain = false;
    if (cp.hash) {
      // the checkpoint's block must be an ancestor of (or be) the requested block, as seen by a
      // provider that is itself on the requested branch; otherwise rewind and read that window again
      for (const p of providers) {
        if (await confirm(p) !== true) continue;
        let now: string | null;
        try { now = at === o.toBlock ? toHash : await hashOn(p, at); } catch { if (o.signal.aborted) throw abortError(); continue; }
        sameChain = now === cp.hash.toLowerCase();
        if (sameChain) contributors.add(p);
        break;
      }
    }
    if (sameChain && at >= o.toBlock) return { logs: [...logs.values()], block: at, hash: cp.hash!.toLowerCase() };
    // a reorg (or a lower requested head) rewinds below the lower of the checkpoint and the target
    const base = at < o.toBlock ? at : o.toBlock;
    start = sameChain ? at + 1n : (base + 1n > deploy + REORG_WINDOW ? base + 1n - REORG_WINDOW : deploy);
    for (const [id, l] of logs) if (BigInt(l.block) >= start) logs.delete(id);
  }
  const save = (scannedTo: bigint, hash: string | null) => {
    cp = { scannedTo: scannedTo.toString(), hash, logs: [...logs.values()], verified };
    o.store.set(o.key, JSON.stringify(cp));
  };
  let preferred = 0;
  let cursor = start;
  o.onProgress?.({ from: deploy, to: o.toBlock, cursor });
  while (cursor <= o.toBlock) {
    if (o.signal.aborted) throw abortError();
    const failures: string[] = [];
    let done: { end: bigint; got: RpcLog[] } | null = null;
    for (let k = 0; k < providers.length && !done; k++) {
      const pi = (preferred + k) % providers.length, p = providers[pi];
      if (cursor < p.prunedBelow) { failures.push(`${p.host}: history pruned`); continue; }
      const off = onBranch.get(p);
      if (off !== undefined && off !== true) { failures.push(`${p.host}: ${off}`); continue; }
      let tries = 0;
      while (!done) {
        const end = cursor + p.maxRange - 1n > o.toBlock ? o.toBlock : cursor + p.maxRange - 1n;
        const filter = { address: contract, topics: [ORNAMENT_BOUGHT_TOPIC, null, null, refTopic], fromBlock: hex(cursor), toBlock: hex(end) };
        try {
          const res = await call(rpc, p.url, "eth_getLogs", [filter], o.signal, timeoutMs);
          if (!Array.isArray(res)) throw new RpcError("eth_getLogs did not return a list.", 200);
          for (const l of res as RpcLog[]) {
            const n = BigInt(l.blockNumber);
            if (l.address?.toLowerCase() !== contract || l.topics?.[0]?.toLowerCase() !== ORNAMENT_BOUGHT_TOPIC || l.topics?.[3]?.toLowerCase() !== refTopic || n < cursor || n > end)
              throw new RpcError("The provider returned a log outside the requested filter.", 200);
          }
          // accept the range (even an empty one) only from a provider on the requested branch
          const branch = (res as RpcLog[]).some((l) => BigInt(l.blockNumber) === o.toBlock && !l.removed && l.blockHash && l.blockHash.toLowerCase() !== toHash)
            ? `returned a log from another branch at block ${o.toBlock.toLocaleString("en-US")}` : await confirm(p);
          if (branch !== true) { onBranch.set(p, branch); failures.push(`${p.host}: ${branch}`); break; }
          contributors.add(p);
          done = { end, got: res as RpcLog[] };
          preferred = pi;
        } catch (e) {
          if (o.signal.aborted) throw abortError();
          const c = classify(e);
          const why = (e as Error)?.message?.split("\n")[0] ?? String(e);
          if (c.kind === "range") {
            const span = end - cursor + 1n;
            if (span <= 1n) { failures.push(`${p.host}: ${why}`); break; }
            const next = c.limit && c.limit < span ? c.limit : span / 2n;
            p.maxRange = next < 1n ? 1n : next;
            continue; // split: bounded by log2(range), no backoff needed
          }
          if (c.kind === "pruned") { p.prunedBelow = end + 1n > p.prunedBelow ? end + 1n : p.prunedBelow; failures.push(`${p.host}: history pruned`); break; }
          tries++;
          if (tries >= attempts) { failures.push(`${p.host}: ${why}`); break; }
          await sleep(Math.min(8000, 500 * 2 ** (tries - 1)) * (c.kind === "rate" ? 2 : 1), o.signal);
        }
      }
    }
    if (!done) {
      const progress = { from: deploy, to: o.toBlock, cursor };
      throw new ScanError(`Blocks ${cursor.toLocaleString("en-US")} onward could not be read from any provider (${failures.join("; ")}).`, progress);
    }
    for (const l of done.got) {
      if (l.removed) continue;
      const id = `${l.transactionHash.toLowerCase()}:${BigInt(l.logIndex)}`;
      logs.set(id, { id, block: BigInt(l.blockNumber).toString(), kind: kindOf(l.data) });
    }
    cursor = done.end + 1n;
    save(done.end, null); // resumable progress only; verified once the target is re-checked below
    o.onProgress?.({ from: deploy, to: o.toBlock, cursor });
  }
  if (o.signal.aborted) throw abortError();
  // Before calling the result verified, every provider whose logs were used must still have the
  // requested block at the target height: a reorg during the read (on any contributing provider)
  // leaves the scan unverified, the last verified total stands as stale, and the next scan rewinds.
  const progress = { from: deploy, to: o.toBlock, cursor };
  const at = o.toBlock.toLocaleString("en-US");
  if (contributors.size === 0) throw new ScanError(`No provider on the requested branch at block ${at} supplied the logs, so the total is not marked verified.`, progress);
  for (const p of contributors) {
    let now: string | null;
    try { now = await hashOn(p, o.toBlock); } catch (e) {
      if (o.signal.aborted) throw abortError();
      throw new ScanError(`Block ${at} could not be re-checked on ${p.host}, which supplied logs, so the total is not marked verified.`, progress);
    }
    if (now !== toHash) throw new ScanError(`Block ${at} was replaced by a chain reorganisation on ${p.host} while reading; the total is not marked verified.`, progress);
  }
  verified = { block: o.toBlock.toString(), hash: toHash, logs: [...logs.values()] };
  save(o.toBlock, toHash);
  return { logs: [...logs.values()], block: o.toBlock, hash: toHash };
}

// ---------------------------------------------------------------- one wallet's earnings over time

export interface EarningsState {
  status: "idle" | "scanning" | "ok" | "error";
  /** Last complete, hash-checked total; kept through later failures and never replaced by zero. */
  verified: Verified | null;
  /** Canonical hash of verified.block when it was verified. */
  verifiedHash: string | null;
  /** The confirmed block the current or last scan is aiming for. */
  target: bigint | null;
  progress: Progress | null;
  error: string | null;
}

/**
 * Keeps one wallet's referral earnings current: one scan at a time, re-run when a newer confirmed
 * block is requested, stopped for good by stop() (wallet or network change, unmount).
 */
export class EarningsTracker {
  state: EarningsState = { status: "idle", verified: null, verifiedHash: null, target: null, progress: null, error: null };
  private ctl = new AbortController();
  private running = false;
  /** The newest requested confirmed block, replaced whenever its height or its hash changes. */
  private want: { block: bigint; hash: string } | null = null;
  /** The request the current verified total answers; the loop runs until it is `want`. */
  private settled: { block: bigint; hash: string } | null = null;
  constructor(private o: Omit<ScanOptions, "toBlock" | "toHash" | "signal" | "onProgress"> & { prices: readonly bigint[]; onChange: (s: EarningsState) => void }) {
    // the last verified total survives a failed later scan and a reload; it is labelled with its block
    const v = lastVerified(loadCheckpoint(o.store, o.key));
    if (v) {
      try { this.state = { ...this.state, verified: totalsOf(v.logs, o.prices, BigInt(v.block)), verifiedHash: v.hash.toLowerCase() }; } catch { /* shown after a scan */ }
    }
  }
  private set(s: Partial<EarningsState>) { this.state = { ...this.state, ...s }; this.o.onChange(this.state); }
  get stopped() { return this.ctl.signal.aborted; }
  /**
   * Ask for totals at this confirmed block. A new height or a new hash at any height (a reorg)
   * replaces the target; a running scan finishes first and the loop then scans for the new one.
   * Repeating the request that last failed waits for retry().
   */
  request(block: bigint, hash: string) {
    if (this.stopped) return;
    const h = hash.toLowerCase();
    if (this.want && this.want.block === block && this.want.hash === h) return;
    this.want = { block, hash: h };
    if (!this.running) void this.loop();
  }
  /** Retry after a failure, at the newest requested block. */
  retry() { if (!this.stopped && !this.running && this.want && this.want !== this.settled) void this.loop(); }
  stop() { this.ctl.abort(); }
  private async loop() {
    this.running = true;
    try {
      while (this.want && !this.stopped && this.want !== this.settled) {
        const t = this.want;
        this.set({ status: "scanning", target: t.block, error: null });
        try {
          const r = await scanReferralLogs({ ...this.o, toBlock: t.block, toHash: t.hash, signal: this.ctl.signal, onProgress: (progress) => { if (!this.stopped) this.set({ progress }); } });
          if (this.stopped) return;
          this.settled = t;
          this.set({ status: "ok", verified: totalsOf(r.logs, this.o.prices, r.block), verifiedHash: r.hash, progress: null });
        } catch (e) {
          if (this.stopped || (e as Error).name === "AbortError") return;
          this.set({ status: "error", error: (e as Error).message ?? String(e), progress: e instanceof ScanError ? e.progress : this.state.progress });
          break;
        }
      }
    } finally { this.running = false; }
  }
}
