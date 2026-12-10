// Client for the documented IMD routes only (https://imd.fun/docs/llms.txt, GET /openapi.json).
// An answer that never arrived is `ambiguous`: the caller reconciles and may only resend identical bytes.
import { API_ORIGIN } from '../../judging/aggregate/evidence.mjs';
import { ensure, sha256, ServiceError } from './util.mjs';

export function createImd(origin, { fetch: get = globalThis.fetch, timeoutMs = 30_000 } = {}) {
  async function call(method, path, { token, body, headers = {}, raw = false, maxBytes = 4_000_000, expect = [200] } = {}) {
    let res, bytes;
    try {
      res = await get(origin + path, { method, redirect: 'error', signal: AbortSignal.timeout(timeoutMs), body,
        headers: { accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers } });
      bytes = Buffer.from(await res.arrayBuffer());
    } catch (error) {
      throw new ServiceError('imd_unreachable', `IMD did not answer ${method} ${path}`, 503, { ambiguous: method === 'POST', cause: error.message });
    }
    ensure(bytes.length <= maxBytes, 'imd_response_too_large', `IMD answer to ${path} is too large`, 502);
    if (raw && res.ok) return bytes;
    let data;
    try { data = JSON.parse(bytes.toString('utf8')); }
    catch { throw new ServiceError('imd_malformed', `IMD answered ${path} without JSON`, 502, { ambiguous: method === 'POST' && res.status < 500 ? true : method === 'POST', status: res.status }); }
    if (!expect.includes(res.status)) {
      throw new ServiceError('imd_refused', `IMD answered ${res.status} ${data.error ?? ''}`.trim(), res.status >= 500 ? 503 : 409,
        { ambiguous: method === 'POST' && res.status >= 500, status: res.status, error: data.error, problems: data.problems, detail: data.detail, reason: data.reason });
    }
    return { status: res.status, data };
  }
  return {
    origin,
    /** For the aggregator, which names its sources by the pinned production origin. Outages surface as 503. */
    async fetchPublic(url, init) {
      ensure(String(url).startsWith(API_ORIGIN + '/'), 'imd_origin', 'Unexpected origin', 500);
      let res;
      try { res = await get(origin + String(url).slice(API_ORIGIN.length), init); }
      catch (error) { throw new ServiceError('imd_unreachable', 'IMD did not answer a public read', 503, { cause: error.message }); }
      if (!res.ok) throw new ServiceError('imd_refused', `IMD answered ${res.status} to a public read`, 503, { status: res.status });
      return res;
    },
    capabilities: async () => (await call('GET', '/requests/capabilities')).data,
    check: async (action, input) => (await call('POST', '/requests/check', { body: JSON.stringify({ action, input }) })).data,
    quote: async (token, body) => (await call('POST', '/requests/quote', { token, body, expect: [200, 201] })).data,
    challenge: async (token, id) => (await call('POST', `/requests/${id}/submit`, { token, expect: [402] })).data,
    submit: (token, id, header, body) => call('POST', `/requests/${id}/submit`, { token, body, headers: { 'PAYMENT-SIGNATURE': header }, expect: [200, 202] }),
    order: async (token, id) => (await call('GET', `/requests/${id}`, { token })).data,
    goal: async id => (await call('GET', `/goals/${id}`)).data,
    submissions: async id => (await call('GET', `/jobs/${id}/submissions`, { maxBytes: 64_000_000 })).data,
    oracle: async id => (await call('GET', `/oracle/requests/${id}`, { maxBytes: 64_000_000 })).data,
    attestation: async id => (await call('GET', `/oracle/requests/${id}/attestation`)).data,
    async artifact(hash, maxBytes = 64_000) {
      ensure(/^[0-9a-f]{64}$/.test(hash), 'artifact_hash', 'Artifact hash must be SHA-256 hex', 502);
      const bytes = await call('GET', `/artifacts/${hash}`, { raw: true, maxBytes });
      ensure(sha256(bytes) === hash, 'artifact_tampered', `Artifact ${hash} does not hash to its name`, 502);
      return bytes;
    },
  };
}
