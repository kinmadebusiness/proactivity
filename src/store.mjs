import { DatabaseSync } from 'node:sqlite';
import {
  createHash,
  createHmac,
  randomBytes,
  randomUUID,
  scryptSync,
  timingSafeEqual,
} from 'node:crypto';

export const DAY = 86_400_000;
export const iso = (time) => (time == null ? null : new Date(time).toISOString());
export const digest = (value) => createHash('sha256').update(value).digest('hex');
export const token = () => randomBytes(32).toString('base64url');
export const id = () => randomUUID();
export const own = (value, key) => Object.hasOwn(value, key);
export const canonical = (value) => {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value !== null && typeof value === 'object') {
    return (
      '{' +
      Object.keys(value)
        .sort()
        .map((key) => JSON.stringify(key) + ':' + canonical(value[key]))
        .join(',') +
      '}'
    );
  }
  return JSON.stringify(value);
};

export class Fault extends Error {
  constructor(code, status = 400, detail = {}) {
    super(code);
    this.code = code;
    this.status = status;
    this.detail = detail;
  }
}
export function check(condition, code, status, detail) {
  if (!condition) throw new Fault(code, status, detail);
}
export function line(value, max = 120) {
  check(typeof value === 'string' && value.trim() && value.length <= max, 'INVALID_TEXT');
  return value.trim();
}
export function slug(value) {
  check(typeof value === 'string' && /^[a-z0-9][a-z0-9-]{0,63}$/.test(value), 'INVALID_KEY');
  return value;
}
export function list(value, limit, convert) {
  check(Array.isArray(value) && value.length <= limit, 'INVALID_LIST');
  return value.map(convert);
}
export function count(value, min, max) {
  check(Number.isSafeInteger(value) && value >= min && value <= max, 'INVALID_INTEGER');
  return value;
}
export function oneOf(value, values) {
  check(values.includes(value), 'INVALID_CHOICE');
  return value;
}
export function url(value) {
  let link;
  try {
    link = new URL(line(value, 2048));
  } catch {
    throw new Fault('INVALID_SOURCE_URL');
  }
  check(link.protocol === 'https:' && !link.username && !link.password, 'INVALID_SOURCE_URL');
  return link.href;
}
export function same(a, b) {
  return (
    typeof a === 'string' &&
    typeof b === 'string' &&
    Buffer.byteLength(a) === Buffer.byteLength(b) &&
    timingSafeEqual(Buffer.from(a), Buffer.from(b))
  );
}

const schema = [
  'CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS accounts (id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, label TEXT NOT NULL, salt TEXT NOT NULL, password TEXT NOT NULL, plan TEXT NOT NULL, limits TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS entitlements (account TEXT PRIMARY KEY REFERENCES accounts(id), expires INTEGER)',
  "CREATE TABLE IF NOT EXISTS agents (id TEXT PRIMARY KEY, account TEXT REFERENCES accounts(id), name TEXT NOT NULL, state TEXT NOT NULL, grants TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 0, wake_revision INTEGER NOT NULL DEFAULT 0, turn TEXT, disposition TEXT, blocked_until INTEGER, delivery TEXT NOT NULL DEFAULT 'manual')",
  'CREATE TABLE IF NOT EXISTS credentials (hash TEXT PRIMARY KEY, account TEXT REFERENCES accounts(id), agent TEXT REFERENCES agents(id), kind TEXT NOT NULL, expires INTEGER, family TEXT NOT NULL, used INTEGER NOT NULL DEFAULT 0)',
  'CREATE INDEX IF NOT EXISTS credentials_agent ON credentials(agent)',
  'CREATE TABLE IF NOT EXISTS records (agent TEXT REFERENCES agents(id), kind TEXT, key TEXT, topic TEXT NOT NULL, data TEXT NOT NULL, rev INTEGER NOT NULL, updated INTEGER NOT NULL, PRIMARY KEY(agent,kind,key))',
  'CREATE INDEX IF NOT EXISTS records_recent ON records(agent,topic,updated DESC)',
  'CREATE TABLE IF NOT EXISTS record_versions (agent TEXT REFERENCES agents(id), kind TEXT, key TEXT, topic TEXT NOT NULL, data TEXT NOT NULL, rev INTEGER NOT NULL, updated INTEGER NOT NULL, PRIMARY KEY(agent,kind,key,rev))',
  'CREATE TABLE IF NOT EXISTS journal (seq INTEGER PRIMARY KEY, agent TEXT REFERENCES agents(id), at INTEGER NOT NULL, kind TEXT NOT NULL, data TEXT NOT NULL, prev TEXT NOT NULL, hash TEXT NOT NULL)',
  'CREATE INDEX IF NOT EXISTS journal_agent ON journal(agent,seq DESC)',
  'CREATE TABLE IF NOT EXISTS operations (actor TEXT, key TEXT, req TEXT, value TEXT, PRIMARY KEY(actor,key))',
  'CREATE TABLE IF NOT EXISTS wakes (id TEXT PRIMARY KEY, agent TEXT REFERENCES agents(id), reason TEXT NOT NULL, ref TEXT, source TEXT, due INTEGER NOT NULL, state TEXT NOT NULL, generation INTEGER NOT NULL, sub TEXT, attempt INTEGER, ack INTEGER, status TEXT, UNIQUE(agent,source))',
  "CREATE UNIQUE INDEX IF NOT EXISTS wakes_pending ON wakes(agent) WHERE state='pending'",
  'CREATE INDEX IF NOT EXISTS wakes_due ON wakes(state,due)',
  'CREATE INDEX IF NOT EXISTS wakes_attempt ON wakes(agent,attempt)',
  'CREATE TABLE IF NOT EXISTS subscriptions (agent TEXT PRIMARY KEY REFERENCES agents(id), id TEXT NOT NULL, callback TEXT NOT NULL, secret TEXT NOT NULL, expires INTEGER, revision INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS work (id TEXT PRIMARY KEY, account TEXT REFERENCES accounts(id), requester TEXT REFERENCES agents(id), worker TEXT REFERENCES agents(id), topic TEXT NOT NULL, title TEXT NOT NULL, brief TEXT NOT NULL, state TEXT NOT NULL, hints TEXT NOT NULL, result TEXT, sha TEXT, created INTEGER NOT NULL, updated INTEGER NOT NULL)',
  'CREATE INDEX IF NOT EXISTS work_people ON work(account,requester,worker,state)',
  'CREATE TABLE IF NOT EXISTS shared (id TEXT PRIMARY KEY, account TEXT REFERENCES accounts(id), author TEXT REFERENCES agents(id), audience TEXT NOT NULL, topic TEXT NOT NULL, value TEXT NOT NULL, hash TEXT NOT NULL, at INTEGER NOT NULL, revoked INTEGER)',
  'CREATE INDEX IF NOT EXISTS shared_account ON shared(account,at DESC)',
  'CREATE TABLE IF NOT EXISTS reviews (publication TEXT REFERENCES shared(id), reviewer TEXT REFERENCES agents(id), result TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(publication,reviewer))',
  'CREATE TABLE IF NOT EXISTS world (url TEXT PRIMARY KEY, feed TEXT NOT NULL, title TEXT NOT NULL, published INTEGER, observed INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS world_origin (url TEXT PRIMARY KEY REFERENCES world(url) ON DELETE CASCADE, publisher TEXT NOT NULL, author TEXT, license TEXT)',
  'CREATE TABLE IF NOT EXISTS feed_status (feed TEXT PRIMARY KEY, at INTEGER NOT NULL, status TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS calls (id TEXT PRIMARY KEY, account TEXT REFERENCES accounts(id), agent TEXT REFERENCES agents(id), at INTEGER NOT NULL, mode TEXT NOT NULL, state TEXT NOT NULL)',
  'CREATE INDEX IF NOT EXISTS calls_usage ON calls(account,mode,at)',
  'CREATE TABLE IF NOT EXISTS resource_usage (account TEXT REFERENCES accounts(id), day INTEGER, writes INTEGER NOT NULL, PRIMARY KEY(account,day))',
];

export const capabilities = ['world', 'wake', 'delegate', 'share'];
export const defaultLimits = {
  agentLimit: null,
  wakesPerDay: null,
  apiCallsPerDay: 0,
  writesPerDay: null,
  memoryVersions: null,
};
export function validateLimits(value = {}) {
  const limits = { ...defaultLimits, ...value };
  check(
    Object.keys(limits).every((key) => own(defaultLimits, key)),
    'INVALID_LIMIT',
  );
  for (const [key, number] of Object.entries(limits)) {
    if (number !== null || key === 'apiCallsPerDay') count(number, 0, 100000);
  }
  return limits;
}
export function grants(value) {
  const topics = list(value?.topics, 50, slug);
  return {
    topics: [...new Set(topics)],
    capabilities: [
      ...new Set(list(value.capabilities ?? [], 4, (item) => oneOf(item, capabilities))),
    ],
  };
}
export function accountView(row) {
  return {
    id: row.id,
    email: row.email,
    label: row.label,
    plan: row.plan,
    expires_at: iso(row.plan_until),
    limits: JSON.parse(row.limits),
  };
}
export function agentView(row) {
  return {
    id: row.id,
    name: row.name,
    state: row.state,
    grants: JSON.parse(row.grants),
    revision: row.revision,
    wake_revision: row.wake_revision,
    in_turn: !!row.turn,
    disposition: row.disposition,
    delivery: row.delivery,
    provider_retry_at: iso(row.blocked_until),
  };
}

export class Store {
  constructor(path, clock = Date.now) {
    this.db = typeof path === 'string' ? new DatabaseSync(path) : path;
    this.clock = clock;
    if (typeof path === 'string')
      this.db.exec(
        'PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; PRAGMA secure_delete=ON',
      );
    this.db.exec(schema[0]);
    const version = this.get('SELECT value FROM meta WHERE key=?', 'schema')?.value;
    check(version == null || ['1', '2', '3'].includes(version), 'UNSUPPORTED_DATABASE', 503);
    if (version !== '3') {
      this.tx(() => {
        for (const sql of schema.slice(1)) this.db.exec(sql);
        this.run(
          'INSERT INTO meta VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',
          'schema',
          '3',
        );
        this.run('INSERT OR IGNORE INTO meta VALUES (?,?)', 'receipt-key', token());
      });
    }
    this.receiptKey = this.get('SELECT value FROM meta WHERE key=?', 'receipt-key').value;
  }
  close() {
    this.db.close();
  }
  run(sql, ...params) {
    return this.db.prepare(sql).run(...params);
  }
  get(sql, ...params) {
    return this.db.prepare(sql).get(...params);
  }
  all(sql, ...params) {
    return this.db.prepare(sql).all(...params);
  }
  tx(fn) {
    if (this.db.transactionSync) return this.db.transactionSync(fn);
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  account(account) {
    const row = this.get(
      'SELECT a.*,e.expires AS plan_until FROM accounts a LEFT JOIN entitlements e ON a.id=e.account WHERE a.id=?',
      account,
    );
    check(row, 'UNKNOWN_WORKSPACE', 404);
    return row;
  }
  agent(account, agent) {
    const row = this.get('SELECT * FROM agents WHERE account=? AND id=?', account, agent);
    check(row, 'UNKNOWN_AGENT', 404);
    return row;
  }
  createOwner({ email, label, password, plan = 'self-hosted', limits }) {
    email = line(email, 254).toLowerCase();
    check(/^[^@\s]+@[^@\s]+$/.test(email), 'INVALID_EMAIL');
    check(
      typeof password === 'string' && password.length >= 14 && password.length <= 256,
      'INVALID_PASSWORD_LENGTH',
    );
    const salt = token(),
      account = id();
    const passwordHash = scryptSync(password, salt, 32).toString('hex');
    this.tx(() => {
      this.insertOwner({ account, email, label, salt, passwordHash, plan, limits });
    });
    return accountView(this.account(account));
  }
  insertOwner({ account, email, label, salt, passwordHash, plan, limits }) {
    check(!this.get('SELECT 1 FROM accounts WHERE email=?', email), 'OWNER_EXISTS', 409);
    this.run(
      'INSERT INTO accounts VALUES (?,?,?,?,?,?,?)',
      account,
      email,
      line(label),
      salt,
      passwordHash,
      line(plan, 40),
      JSON.stringify(validateLimits(limits)),
    );
  }
  findOwner(email, password) {
    check(
      typeof email === 'string' &&
        email.length <= 254 &&
        typeof password === 'string' &&
        password.length <= 256,
      'BAD_LOGIN',
      401,
    );
    const identifier = email.trim().toLowerCase();
    const row = this.get('SELECT * FROM accounts WHERE email=?', identifier);
    const computed = scryptSync(password, row?.salt ?? this.receiptKey, 32).toString('hex');
    check(same(computed, row?.password), 'BAD_LOGIN', 401);
    return row;
  }
  meterWrite(account, serverTime = this.clock()) {
    const limits = JSON.parse(this.account(account).limits);
    if (limits.writesPerDay == null) return;
    const day = Math.floor(serverTime / DAY);
    const usage =
      this.get('SELECT writes FROM resource_usage WHERE account=? AND day=?', account, day)
        ?.writes ?? 0;
    check(usage < limits.writesPerDay, 'PLAN_WRITE_LIMIT', 429, { retry_at: iso((day + 1) * DAY) });
    this.run(
      'INSERT INTO resource_usage VALUES (?,?,1) ON CONFLICT(account,day) DO UPDATE SET writes=writes+1',
      account,
      day,
    );
  }
  issue(account, agent, kind, expires = null, family = id()) {
    const value = token();
    this.run(
      'INSERT INTO credentials VALUES (?,?,?,?,?,?,0)',
      digest(value),
      account,
      agent,
      kind,
      expires,
      family,
    );
    return value;
  }
  auth(value, kinds) {
    const row =
      typeof value === 'string' && /^[\w-]{43}$/.test(value)
        ? this.get('SELECT * FROM credentials WHERE hash=?', digest(value))
        : null;
    check(
      row &&
        !row.used &&
        kinds.includes(row.kind) &&
        (row.expires == null || row.expires > this.clock()),
      'AUTH_REQUIRED',
      401,
    );
    return row;
  }
  revoke(value) {
    this.run('DELETE FROM credentials WHERE hash=?', digest(value));
  }
  operation(actor, key, payload, fn) {
    check(typeof key === 'string' && /^[a-zA-Z0-9_-]{1,120}$/.test(key), 'INVALID_REQUEST_ID');
    const req = digest(canonical(payload));
    const prior = this.get('SELECT req,value FROM operations WHERE actor=? AND key=?', actor, key);
    if (prior) {
      check(same(req, prior.req), 'REQUEST_ID_CONFLICT', 409);
      return JSON.parse(prior.value);
    }
    const value = fn();
    this.run('INSERT INTO operations VALUES (?,?,?,?)', actor, key, req, JSON.stringify(value));
    return value;
  }
  append(agent, kind, data) {
    const prev =
      this.get('SELECT hash FROM journal WHERE agent=? ORDER BY seq DESC LIMIT 1', agent)?.hash ??
      'genesis';
    const at = this.clock(),
      value = canonical(data);
    const hash = digest(canonical([agent, at, kind, value, prev]));
    this.run(
      'INSERT INTO journal(agent,at,kind,data,prev,hash) VALUES(?,?,?,?,?,?)',
      agent,
      at,
      kind,
      value,
      prev,
      hash,
    );
    return hash;
  }
  journal(agent, { before = Number.MAX_SAFE_INTEGER, limit = 60 } = {}) {
    return this.all(
      'SELECT * FROM journal WHERE agent=? AND seq<? ORDER BY seq DESC LIMIT ?',
      agent,
      count(before, 1, Number.MAX_SAFE_INTEGER),
      count(limit, 1, 200),
    ).map((row) => ({
      seq: row.seq,
      at: iso(row.at),
      kind: row.kind,
      data: JSON.parse(row.data),
      prev: row.prev,
      hash: row.hash,
    }));
  }
  verify(agent) {
    let prev = 'genesis',
      entries = 0;
    for (const row of this.db
      .prepare('SELECT * FROM journal WHERE agent=? ORDER BY seq')
      .iterate(agent)) {
      if (
        row.prev !== prev ||
        row.hash !== digest(canonical([agent, row.at, row.kind, row.data, prev]))
      ) {
        return { valid: false, last_valid: prev, failed_at: row.seq, entries };
      }
      if (row.kind.startsWith('record.')) {
        const data = JSON.parse(row.data);
        const version = this.get(
          'SELECT data,topic FROM record_versions WHERE agent=? AND kind=? AND key=? AND rev=?',
          agent,
          row.kind.slice(7),
          data.key,
          data.version,
        );
        if (!version || version.topic !== data.topic || digest(version.data) !== data.sha256) {
          return { valid: false, last_valid: prev, failed_at: row.seq, entries };
        }
      }
      prev = row.hash;
      entries++;
    }
    const changed = this.get(
      'SELECT r.key FROM records r LEFT JOIN record_versions v ON v.agent=r.agent AND v.kind=r.kind AND v.key=r.key AND v.rev=r.rev WHERE r.agent=? AND (v.data IS NULL OR v.data<>r.data OR v.topic<>r.topic OR v.rev<>(SELECT max(n.rev) FROM record_versions n WHERE n.agent=r.agent AND n.kind=r.kind AND n.key=r.key))',
      agent,
    );
    if (changed) return { valid: false, head: prev, failed_record: changed.key, entries };
    return { valid: true, head: prev, entries };
  }
  receipt(event) {
    return createHmac('sha256', this.receiptKey)
      .update(canonical([event.agent, event.id, event.sub, event.generation]))
      .digest('base64url');
  }
}
