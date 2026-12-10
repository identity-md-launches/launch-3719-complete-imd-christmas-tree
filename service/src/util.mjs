import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';

/** An error a caller may see. `code` is stable; `status` is the HTTP status the server answers with. */
export class ServiceError extends Error {
  constructor(code, message, status = 409, detail) {
    super(message);
    this.name = 'ServiceError';
    Object.assign(this, { code, status, detail });
  }
}
export const fail = (code, message, status, detail) => { throw new ServiceError(code, message, status, detail); };
export const ensure = (ok, code, message, status, detail) => { if (!ok) fail(code, message, status, detail); };
export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
export const secret = () => randomBytes(32).toString('hex');
export const lower = value => String(value).toLowerCase();
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** The API's canonical JSON: sorted keys, no whitespace, integers only, nothing undefined. */
export function canon(value) {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number') {
    ensure(Number.isSafeInteger(value), 'not_canonical', 'Canonical JSON takes safe integers only');
    return String(value);
  }
  if (Array.isArray(value)) return `[${value.map(canon).join(',')}]`;
  ensure(typeof value === 'object', 'not_canonical', 'Value cannot be canonicalised');
  return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canon(value[key])}`).join(',')}}`;
}

export const json = value => JSON.stringify(value, (_, v) => (typeof v === 'bigint' ? v.toString() : v));

/** Production pins, with deployment-only values from the environment. Secrets are never read from here. */
export function loadConfig(env = process.env) {
  const base = JSON.parse(readFileSync(new URL('../config/mainnet.json', import.meta.url), 'utf8'));
  const list = value => value.split(',').map(v => v.trim()).filter(Boolean);
  if (env.IMD_TREE_RPC_URLS) base.rpcUrls = list(env.IMD_TREE_RPC_URLS);
  if (env.IMD_TREE_PUBLIC_ORIGIN) base.publicOrigin = env.IMD_TREE_PUBLIC_ORIGIN.replace(/\/$/, '');
  if (env.IMD_TREE_PAID_ACTIONS === 'enabled') base.paidActionsEnabled = true;
  return base;
}
