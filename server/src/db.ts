import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import pg from 'pg';

/**
 * Minimal async database interface with two drivers:
 *   - SQLite (default): a file in DATA_DIR, zero setup, single instance.
 *   - PostgreSQL: set DATABASE_URL=postgres://user:pass@host:5432/db (Cloud SQL, RDS, a container...).
 * SQL is written once with `?` placeholders and portable types (TEXT, INTEGER, BIGINT).
 */
export interface DB {
  dialect: 'sqlite' | 'postgres';
  all<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T[]>;
  get<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T | undefined>;
  run(sql: string, ...params: unknown[]): Promise<{ changes: number }>;
  exec(sql: string): Promise<void>;
  close(): Promise<void>;
}

type Param = string | number | bigint | null | Uint8Array;
const norm = (params: unknown[]): Param[] =>
  params.map((p) => (p === undefined ? null : typeof p === 'boolean' ? (p ? 1 : 0) : (p as Param)));

// ------------------------------------------------------------------ SQLite
class SqliteDB implements DB {
  dialect = 'sqlite' as const;
  private db: DatabaseSync;
  constructor(path: string) {
    this.db = new DatabaseSync(path);
    if (path !== ':memory:') this.db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
    this.db.exec('PRAGMA foreign_keys = ON;');
  }
  async all<T>(sql: string, ...params: unknown[]) {
    return this.db.prepare(sql).all(...norm(params)) as T[];
  }
  async get<T>(sql: string, ...params: unknown[]) {
    return this.db.prepare(sql).get(...norm(params)) as T | undefined;
  }
  async run(sql: string, ...params: unknown[]) {
    const r = this.db.prepare(sql).run(...norm(params));
    return { changes: Number(r.changes) };
  }
  async exec(sql: string) {
    this.db.exec(sql);
  }
  async close() {
    this.db.close();
  }
}

// ------------------------------------------------------------------ PostgreSQL
// BIGINT (int8) and COUNT(*) come back as strings by default; our values are ms timestamps and counts.
pg.types.setTypeParser(20, (v) => Number(v));

function toPg(sql: string) {
  let i = 0;
  return sql.replace(/\?/g, () => `$${++i}`);
}

class PostgresDB implements DB {
  dialect = 'postgres' as const;
  pool: pg.Pool;
  constructor(connectionString: string) {
    this.pool = new pg.Pool({ connectionString, max: Number(process.env.DATABASE_POOL_SIZE ?? 10) });
  }
  async all<T>(sql: string, ...params: unknown[]) {
    return (await this.pool.query(toPg(sql), norm(params))).rows as T[];
  }
  async get<T>(sql: string, ...params: unknown[]) {
    return (await this.pool.query(toPg(sql), norm(params))).rows[0] as T | undefined;
  }
  async run(sql: string, ...params: unknown[]) {
    const r = await this.pool.query(toPg(sql), norm(params));
    return { changes: r.rowCount ?? 0 };
  }
  async exec(sql: string) {
    await this.pool.query(sql);
  }
  async close() {
    await this.pool.end();
  }
}

// ------------------------------------------------------------------ schema
// Portable SQL only. Timestamps are milliseconds since epoch (BIGINT). Booleans are INTEGER 0/1.
const MIGRATIONS: string[] = [
  `
  CREATE TABLE users (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL,
    display_name TEXT NOT NULL,
    email TEXT,
    provider TEXT NOT NULL,
    subject TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'admin',
    created_at BIGINT NOT NULL,
    last_login_at BIGINT,
    UNIQUE (provider, subject)
  );
  CREATE TABLE sessions (
    id_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at BIGINT NOT NULL,
    expires_at BIGINT NOT NULL,
    ip TEXT,
    user_agent TEXT
  );
  CREATE INDEX sessions_expires ON sessions(expires_at);
  CREATE TABLE problems (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    difficulty TEXT NOT NULL DEFAULT 'medium',
    languages TEXT NOT NULL DEFAULT '{}',
    tests_visible INTEGER NOT NULL DEFAULT 0,
    created_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL
  );
  CREATE TABLE pads (
    id TEXT PRIMARY KEY,
    token TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    candidate_name TEXT NOT NULL DEFAULT '',
    candidate_email TEXT NOT NULL DEFAULT '',
    problem_id TEXT REFERENCES problems(id) ON DELETE SET NULL,
    problem TEXT,
    language TEXT NOT NULL,
    codes TEXT NOT NULL DEFAULT '{}',
    notes TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'active',
    created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    created_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL,
    ended_at BIGINT
  );
  CREATE TABLE runs (
    id TEXT PRIMARY KEY,
    pad_id TEXT NOT NULL REFERENCES pads(id) ON DELETE CASCADE,
    mode TEXT NOT NULL,
    language TEXT NOT NULL,
    actor TEXT NOT NULL,
    status TEXT NOT NULL,
    code TEXT NOT NULL,
    result TEXT NOT NULL,
    created_at BIGINT NOT NULL
  );
  CREATE INDEX runs_pad ON runs(pad_id, created_at);
  `,
  `
  ALTER TABLE users ADD COLUMN password_hash TEXT;
  ALTER TABLE users ADD COLUMN disabled INTEGER NOT NULL DEFAULT 0;
  CREATE UNIQUE INDEX users_local_username ON users(username) WHERE provider = 'local';
  ALTER TABLE pads ADD COLUMN tests TEXT NOT NULL DEFAULT '{}';
  ALTER TABLE runs ADD COLUMN actor_name TEXT NOT NULL DEFAULT '';
  `,
  `
  -- Review trail: who joined/left, language switches, test edits, status changes, runs...
  CREATE TABLE pad_events (
    id TEXT PRIMARY KEY,
    pad_id TEXT NOT NULL REFERENCES pads(id) ON DELETE CASCADE,
    type TEXT NOT NULL,
    actor_role TEXT NOT NULL,
    actor_name TEXT NOT NULL DEFAULT '',
    actor_user_id TEXT,
    data TEXT NOT NULL DEFAULT '{}',
    created_at BIGINT NOT NULL
  );
  CREATE INDEX pad_events_pad ON pad_events(pad_id, created_at);
  -- Periodic snapshots of the shared code for playback.
  CREATE TABLE code_snapshots (
    id TEXT PRIMARY KEY,
    pad_id TEXT NOT NULL REFERENCES pads(id) ON DELETE CASCADE,
    language TEXT NOT NULL,
    code TEXT NOT NULL,
    created_at BIGINT NOT NULL
  );
  CREATE INDEX code_snapshots_pad ON code_snapshots(pad_id, created_at);
  ALTER TABLE runs ADD COLUMN passed INTEGER;
  ALTER TABLE runs ADD COLUMN total INTEGER;
  ALTER TABLE pads ADD COLUMN started_at BIGINT;
  `,
  `
  -- Sample problems already offered to this install (so deleted samples are not re-created).
  CREATE TABLE seeded_samples (
    title TEXT PRIMARY KEY,
    seeded_at BIGINT NOT NULL
  );
  `,
  `
  -- Single sign-on: in-flight OIDC logins (state -> PKCE verifier + nonce), kept for 10 minutes.
  CREATE TABLE oidc_logins (
    state_hash TEXT PRIMARY KEY,
    code_verifier TEXT NOT NULL,
    nonce TEXT NOT NULL,
    return_to TEXT NOT NULL,
    expires_at BIGINT NOT NULL
  );
  -- One SSO account per email (emails are stored lower-case).
  CREATE UNIQUE INDEX users_oidc_email ON users(email) WHERE provider = 'oidc';
  `,
  `
  -- Last accepted TOTP time step, so a one-time code can't be used twice.
  ALTER TABLE users ADD COLUMN totp_last_step BIGINT;
  `,
];

async function migrate(db: DB) {
  if (db.dialect === 'postgres') await db.exec('SELECT pg_advisory_lock(727274)'); // serialize concurrent instances
  try {
    await db.exec('CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL)');
    const row = await db.get<{ version: number }>('SELECT version FROM schema_version');
    let version = row?.version ?? 0;
    if (!row) await db.run('INSERT INTO schema_version (version) VALUES (0)');
    while (version < MIGRATIONS.length) {
      await db.exec('BEGIN');
      try {
        await db.exec(MIGRATIONS[version]!);
        version++;
        await db.run('UPDATE schema_version SET version = ?', version);
        await db.exec('COMMIT');
      } catch (e) {
        await db.exec('ROLLBACK');
        throw e;
      }
    }
  } finally {
    if (db.dialect === 'postgres') await db.exec('SELECT pg_advisory_unlock(727274)');
  }
}

/** Opens Postgres when a connection string is given, otherwise SQLite in dataDir. Runs migrations. */
export async function openDb(opts: { url?: string; dataDir: string }): Promise<DB> {
  let db: DB;
  if (opts.url) {
    const pdb = new PostgresDB(opts.url);
    // Migrations need a single connection for BEGIN/COMMIT and the advisory lock.
    const client = await pdb.pool.connect();
    const one: DB = {
      dialect: 'postgres',
      all: async (sql, ...p) => (await client.query(toPg(sql), norm(p))).rows,
      get: async (sql, ...p) => (await client.query(toPg(sql), norm(p))).rows[0],
      run: async (sql, ...p) => ({ changes: (await client.query(toPg(sql), norm(p))).rowCount ?? 0 }),
      exec: async (sql) => void (await client.query(sql)),
      close: async () => {},
    };
    try {
      await migrate(one);
    } finally {
      client.release();
    }
    db = pdb;
  } else {
    mkdirSync(opts.dataDir, { recursive: true, mode: 0o700 });
    db = new SqliteDB(join(opts.dataDir, 'openpad.sqlite'));
    await migrate(db);
  }
  return db;
}

export async function openMemoryDb(): Promise<DB> {
  const url = process.env.TEST_DATABASE_URL;
  if (url) {
    // Fresh schema per test process (test files run in parallel) on a throw-away Postgres.
    const schema = `test_${process.pid}`;
    const admin = new pg.Client({ connectionString: url });
    await admin.connect();
    await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE; CREATE SCHEMA ${schema};`);
    await admin.end();
    const scoped = new URL(url);
    scoped.searchParams.set('options', `-c search_path=${schema}`);
    return openDb({ url: scoped.toString(), dataDir: '' });
  }
  const db = new SqliteDB(':memory:');
  await migrate(db);
  return db;
}

export function now() {
  return Date.now();
}
