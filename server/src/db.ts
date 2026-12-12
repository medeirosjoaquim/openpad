import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export type DB = DatabaseSync;

const MIGRATIONS: string[] = [
  `
  CREATE TABLE users (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL,
    display_name TEXT NOT NULL,
    email TEXT,
    provider TEXT NOT NULL,          -- 'password' | 'oidc' (future SSO)
    subject TEXT NOT NULL,           -- provider-specific stable id
    role TEXT NOT NULL DEFAULT 'admin',
    created_at INTEGER NOT NULL,
    last_login_at INTEGER,
    UNIQUE (provider, subject)
  );
  CREATE TABLE sessions (
    id_hash TEXT PRIMARY KEY,        -- sha256 of the cookie value; the raw token is never stored
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    ip TEXT,
    user_agent TEXT
  );
  CREATE INDEX sessions_expires ON sessions(expires_at);
  CREATE TABLE problems (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    difficulty TEXT NOT NULL DEFAULT 'medium',
    languages TEXT NOT NULL DEFAULT '{}', -- JSON: { [lang]: { starter, tests } }
    tests_visible INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE pads (
    id TEXT PRIMARY KEY,
    token TEXT NOT NULL UNIQUE,      -- secret used in the candidate link
    title TEXT NOT NULL,
    candidate_name TEXT NOT NULL DEFAULT '',
    candidate_email TEXT NOT NULL DEFAULT '',
    problem_id TEXT REFERENCES problems(id) ON DELETE SET NULL,
    problem TEXT,                    -- JSON snapshot of the problem at creation time
    language TEXT NOT NULL,
    codes TEXT NOT NULL DEFAULT '{}',-- JSON: { [lang]: code }
    notes TEXT NOT NULL DEFAULT '',  -- private interviewer notes
    status TEXT NOT NULL DEFAULT 'active', -- 'active' | 'ended'
    created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    ended_at INTEGER
  );
  CREATE TABLE runs (
    id TEXT PRIMARY KEY,
    pad_id TEXT NOT NULL REFERENCES pads(id) ON DELETE CASCADE,
    mode TEXT NOT NULL,
    language TEXT NOT NULL,
    actor TEXT NOT NULL,             -- 'candidate' | 'interviewer'
    status TEXT NOT NULL,
    code TEXT NOT NULL,
    result TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX runs_pad ON runs(pad_id, created_at);
  `,
  `
  -- Interviewer accounts managed in the app ('local' provider). The infra-provisioned admin keeps provider 'password'.
  ALTER TABLE users ADD COLUMN password_hash TEXT;
  ALTER TABLE users ADD COLUMN disabled INTEGER NOT NULL DEFAULT 0;
  CREATE UNIQUE INDEX users_local_username ON users(username) WHERE provider = 'local';
  -- Tests added/edited by interviewers for a single interview (override the problem's tests per language).
  ALTER TABLE pads ADD COLUMN tests TEXT NOT NULL DEFAULT '{}';
  ALTER TABLE runs ADD COLUMN actor_name TEXT NOT NULL DEFAULT '';
  `,
];

export function openDb(dataDir: string): DB {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(join(dataDir, 'openpad.sqlite'));
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  migrate(db);
  return db;
}

export function openMemoryDb(): DB {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  migrate(db);
  return db;
}

function migrate(db: DB) {
  db.exec('CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL)');
  const row = db.prepare('SELECT version FROM schema_version').get() as { version: number } | undefined;
  let version = row?.version ?? 0;
  if (!row) db.prepare('INSERT INTO schema_version (version) VALUES (0)').run();
  while (version < MIGRATIONS.length) {
    db.exec('BEGIN');
    try {
      db.exec(MIGRATIONS[version]!);
      version++;
      db.prepare('UPDATE schema_version SET version = ?').run(version);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
}

export function now() {
  return Date.now();
}
