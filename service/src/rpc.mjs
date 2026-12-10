// JSON-RPC over several independent providers. `request` fails over; `agree` needs matching answers from
// `agreement` providers, and is used for everything that decides what was judged or paid.
import { canon, fail, ServiceError } from './util.mjs';

const stringify = v => canon(JSON.parse(JSON.stringify(v ?? null, (_, x) => (typeof x === 'number' && !Number.isSafeInteger(x) ? String(x) : x))));

export function createRpc(urls, { agreement = Math.min(2, urls.length), fetch: get = globalThis.fetch, timeoutMs = 20_000 } = {}) {
  let id = 0;
  const one = async (url, method, params) => {
    const res = await get(url, {
      method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = await res.json();
    if (body.error) throw Object.assign(new Error(body.error.message ?? 'RPC error'), { rpc: true, data: body.error.data });
    if (!('result' in body)) throw new Error('Malformed RPC answer');
    return body.result;
  };
  return {
    agreement,
    /** The same client restricted to some providers (by index), with the same agreement threshold. */
    subset(indices) {
      return createRpc(indices.map(i => urls[i]), { agreement, fetch: get, timeoutMs });
    },
    /** Every provider's own answer, in order; a failed or empty answer is null. Nothing is combined. */
    async each(method, params = []) {
      const settled = await Promise.allSettled(urls.map(url => one(url, method, params)));
      return settled.map(s => (s.status === 'fulfilled' ? s.value : null));
    },
    async request(method, params = [], accept = () => true) {
      let last;
      for (const url of urls) {
        try { const result = await one(url, method, params); if (accept(result)) return result; last = new Error('Unusable answer'); }
        catch (error) { last = error; }
      }
      throw new ServiceError('rpc_unavailable', `No RPC answered ${method}: ${last?.message}`, 503, { rpc: !!last?.rpc, data: last?.data });
    },
    async agree(method, params = [], map = v => v) {
      const settled = await Promise.allSettled(urls.map(url => one(url, method, params)));
      const votes = new Map();
      for (const s of settled) {
        // A provider that has not got the block yet abstains; it does not contradict the others.
        if (s.status !== 'fulfilled' || s.value === null) continue;
        const value = map(s.value);
        const key = stringify(value);
        const seen = votes.get(key) ?? { n: 0, value };
        seen.n++; votes.set(key, seen);
      }
      const best = [...votes.values()].sort((a, b) => b.n - a.n)[0];
      if (!best) fail('rpc_unavailable', `No RPC answered ${method}`, 503);
      // Providers that contradict each other are never outvoted: a split means wait.
      if (votes.size > 1 || best.n < agreement) fail('rpc_disagreement', `RPC providers do not agree on ${method}`, 503);
      return best.value;
    },
  };
}
