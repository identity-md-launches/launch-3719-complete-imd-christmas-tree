// Durable journal. Everything needed to finish or reconcile a paid order is committed before the network
// call that depends on it. A partial unique index allows one live order per judging step, so two visitors,
// two tabs or a restart cannot open a second job or charge twice.
import { chmodSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { canon, ensure, json, sha256 } from './util.mjs';

export function openStore(path = ':memory:') {
  const db = new DatabaseSync(path);
  if (path !== ':memory:') chmodSync(path, 0o600); // rows hold the bearer tokens that read our own orders
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS requests(id TEXT PRIMARY KEY, scope TEXT NOT NULL, active INTEGER NOT NULL, status TEXT NOT NULL, doc TEXT NOT NULL);
    CREATE UNIQUE INDEX IF NOT EXISTS one_active ON requests(scope) WHERE active=1;
    CREATE TABLE IF NOT EXISTS jobs(job_id TEXT PRIMARY KEY, request_id TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS blobs(hash TEXT PRIMARY KEY, kind TEXT NOT NULL, bytes BLOB NOT NULL);
    CREATE TABLE IF NOT EXISTS events(seq INTEGER PRIMARY KEY, at INTEGER NOT NULL, request_id TEXT, type TEXT NOT NULL, data TEXT NOT NULL, prev TEXT NOT NULL, hash TEXT NOT NULL);`);
  const row = r => r && { ...JSON.parse(r.doc), id: r.id, scope: r.scope, active: !!r.active, status: r.status };
  const tx = fn => {
    db.exec('BEGIN IMMEDIATE');
    try { const out = fn(); db.exec('COMMIT'); return out; } catch (error) { db.exec('ROLLBACK'); throw error; }
  };
  const log = (requestId, type, data) => {
    const prev = db.prepare('SELECT hash FROM events ORDER BY seq DESC LIMIT 1').get()?.hash ?? '0'.repeat(64);
    const at = Date.now(), text = json(data ?? {});
    db.prepare('INSERT INTO events(at,request_id,type,data,prev,hash) VALUES(?,?,?,?,?,?)').run(at, requestId, type, text, prev, sha256(canon([prev, at, requestId, type, text])));
  };
  return {
    get: id => row(db.prepare('SELECT * FROM requests WHERE id=?').get(id)),
    active: scope => row(db.prepare('SELECT * FROM requests WHERE scope=? AND active=1').get(scope)),
    open: () => db.prepare('SELECT * FROM requests WHERE active=1').all().map(row),
    create(request) {
      const { id, scope, status, ...doc } = request;
      return tx(() => {
        const existing = row(db.prepare('SELECT * FROM requests WHERE scope=? AND active=1').get(scope));
        if (existing) return { request: existing, created: false };
        db.prepare('INSERT INTO requests VALUES(?,?,1,?,?)').run(id, scope, status, json(doc));
        log(id, 'created', { scope, action: doc.action, requestKey: doc.requestKey, bodySha256: sha256(doc.body) });
        return { request: this.get(id), created: true };
      });
    },
    /** Compare-and-set transition. A request that moved on meanwhile is never overwritten. */
    move(id, from, status, patch = {}, { active = true, event = {}, jobId } = {}) {
      return tx(() => {
        const current = this.get(id);
        ensure(current && [].concat(from).includes(current.status), 'wrong_state', `This step needs a request that is ${[].concat(from).join(' or ')}; it is ${current?.status}`, 409);
        const { id: _, scope, active: was, status: before, ...doc } = { ...current, ...patch };
        if (jobId) {
          const seen = db.prepare('SELECT request_id FROM jobs WHERE job_id=?').get(jobId);
          ensure(!seen || seen.request_id === id, 'job_replayed', 'That job already belongs to another request', 409);
          if (!seen) db.prepare('INSERT INTO jobs VALUES(?,?)').run(jobId, id);
        }
        db.prepare('UPDATE requests SET status=?, active=?, doc=? WHERE id=?').run(status, active ? 1 : 0, json(doc), id);
        if (current.status !== status || Object.keys(event).length) log(id, status, event);
        return this.get(id);
      });
    },
    putBlob(kind, bytes, hash = sha256(bytes)) { db.prepare('INSERT OR IGNORE INTO blobs VALUES(?,?,?)').run(hash, kind, bytes); return hash; },
    blob: hash => { const r = db.prepare('SELECT kind, bytes FROM blobs WHERE hash=?').get(hash); return r && { kind: r.kind, bytes: Buffer.from(r.bytes) }; },
    events: id => db.prepare('SELECT seq, at, type, data FROM events WHERE request_id=? ORDER BY seq').all(id).map(e => ({ ...e, data: JSON.parse(e.data) })),
    verifyJournal() {
      let prev = '0'.repeat(64);
      for (const e of db.prepare('SELECT * FROM events ORDER BY seq').all()) {
        if (e.prev !== prev || e.hash !== sha256(canon([prev, e.at, e.request_id, e.type, e.data]))) return false;
        prev = e.hash;
      }
      return true;
    },
    close: () => db.close(),
  };
}
