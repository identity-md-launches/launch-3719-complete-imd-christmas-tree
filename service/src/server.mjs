// HTTP interface. Contract documented in docs/service/API.md. No route signs, spends or returns a secret.
import { createServer } from 'node:http';
import { ensure, json, ServiceError } from './util.mjs';

const MAX_BODY = 16_384;

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    ensure(size <= MAX_BODY, 'request_too_large', 'Request body is too large', 413);
    chunks.push(chunk);
  }
  if (!size) return {};
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    ensure(value && typeof value === 'object' && !Array.isArray(value), 'invalid_json', 'Expected a JSON object', 400);
    return value;
  } catch (error) { throw error instanceof ServiceError ? error : new ServiceError('invalid_json', 'Body is not JSON', 400); }
}

function limiter(max, windowMs = 60_000) {
  const hits = new Map();
  return key => {
    const now = Date.now();
    if (hits.size > 10_000) for (const [k, v] of hits) if (v.until < now) hits.delete(k);
    const h = hits.get(key);
    if (!h || h.until < now) { hits.set(key, { n: 1, until: now + windowMs }); return; }
    ensure(++h.n <= max, 'slow_down', 'Too many requests. Try again in a minute.', 429);
  };
}

export function createApi({ config, chain, judging, store, readiness, logger = () => {} }) {
  const reads = limiter(120), writes = limiter(20);
  const cached = (ms, fn) => { let at = 0, p; return () => { if (!p || Date.now() - at > ms) { at = Date.now(); p = fn(); p.catch(() => { p = null; }); } return p; }; };
  const getReadiness = cached(300_000, readiness), getStatus = cached(12_000, () => chain.status());
  const routes = [
    ['GET', /^\/v1\/health$/, () => ({ ok: true, journal: store.verifyJournal() })],
    ['GET', /^\/v1\/readiness$/, () => getReadiness()],
    ['GET', /^\/v1\/status$/, async () => ({ ...await getStatus(), paidActionsEnabled: config.paidActionsEnabled })],
    ['POST', /^\/v1\/judging-requests$/, () => judging.request()],
    ['GET', /^\/v1\/judging-requests\/([0-9a-f-]{36})$/, ([id]) => judging.get(id)],
    ['POST', /^\/v1\/judging-requests\/([0-9a-f-]{36})\/approve$/, ([id], body) => judging.approve(id, body)],
    ['POST', /^\/v1\/judging-requests\/([0-9a-f-]{36})\/payment-signature$/, ([id], body) => judging.signPayment(id, body)],
    ['POST', /^\/v1\/judging-requests\/([0-9a-f-]{36})\/submit$/, ([id], body) => judging.submit(id, body)],
    ['GET', /^\/v1\/results$/, async () => {
      const { status, progress, reason, provenance, evidence, packageSha256, result } = await judging.results();
      return { status, progress, reason: reason ?? null, provenance: provenance ?? null, evidence: evidence ?? null, packageSha256: packageSha256 ?? null,
        evidencePath: packageSha256 ? `/v1/evidence/${packageSha256}.json` : null, winners: result?.winners ?? [], ranking: result?.ranking ?? [] };
    }],
    ['GET', /^\/v1\/settlement$/, () => judging.settlement()],
    ['GET', /^\/v1\/projections\/([0-9a-f]{64})\.json$/, ([hash]) => blob(hash, 'projection')],
    ['GET', /^\/v1\/evidence\/([0-9a-f]{64})\.json$/, ([hash]) => blob(hash, 'results')],
  ];
  function blob(hash, kind) {
    const b = store.blob(hash);
    ensure(b?.kind === kind, 'not_found', 'Not found', 404);
    return b.bytes;
  }
  return createServer(async (req, res) => {
    const origin = req.headers.origin;
    const headers = { 'content-type': 'application/json; charset=utf-8', 'x-content-type-options': 'nosniff', 'cache-control': 'no-store', vary: 'origin',
      ...(config.siteOrigins.includes(origin) ? { 'access-control-allow-origin': origin, 'access-control-allow-headers': 'content-type', 'access-control-allow-methods': 'GET, POST' } : {}) };
    try {
      if (req.method === 'OPTIONS') { res.writeHead(204, headers).end(); return; }
      const path = new URL(req.url, 'http://service').pathname;
      const hit = routes.map(([m, re, fn]) => ({ m, match: re.exec(path), fn })).filter(r => r.match);
      ensure(hit.length, 'not_found', 'Not found', 404);
      const route = hit.find(r => r.m === req.method);
      ensure(route, 'method_not_allowed', 'Method not allowed', 405);
      // A browser may only write from the site itself; a page elsewhere cannot drive a visitor's order.
      ensure(req.method !== 'POST' || !origin || config.siteOrigins.includes(origin), 'origin_not_allowed', 'This origin may not call the service', 403);
      (req.method === 'POST' ? writes : reads)(req.socket.remoteAddress);
      const out = await route.fn(route.match.slice(1), req.method === 'POST' ? await readBody(req) : undefined);
      if (Buffer.isBuffer(out)) res.writeHead(200, { ...headers, 'access-control-allow-origin': '*', 'cache-control': 'public, max-age=31536000, immutable' }).end(out);
      else res.writeHead(200, headers).end(json(out));
    } catch (error) {
      const known = error instanceof ServiceError;
      if (!known) logger(error);
      res.writeHead(known ? error.status : 500, headers).end(json({ error: known ? error.code : 'internal', message: known ? error.message : 'The service failed. Nothing was charged by this call unless the request shows a payment.' }));
    }
  });
}
