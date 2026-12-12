import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { config } from '../config.ts';
import { now, type DB } from '../db.ts';

export const SESSION_COOKIE = 'op_sid';

export type StaffRole = 'admin' | 'interviewer';

export interface User {
  id: string;
  username: string;
  display_name: string;
  email: string | null;
  provider: string;
  role: StaffRole;
}

declare module 'fastify' {
  interface FastifyRequest {
    user?: User;
  }
}

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

/** Finds or creates the user record for an authenticated identity (password today, OIDC later). */
export function upsertUser(db: DB, identity: { provider: string; subject: string; username: string; displayName: string; email?: string; role?: StaffRole }): User {
  const existing = db.prepare('SELECT * FROM users WHERE provider = ? AND subject = ?').get(identity.provider, identity.subject) as User | undefined;
  const t = now();
  if (existing) {
    db.prepare('UPDATE users SET last_login_at = ?, display_name = ?, email = ? WHERE id = ?').run(t, identity.displayName, identity.email ?? null, existing.id);
    return { ...existing, display_name: identity.displayName, email: identity.email ?? null };
  }
  const id = randomUUID();
  db.prepare(
    'INSERT INTO users (id, username, display_name, email, provider, subject, role, created_at, last_login_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(id, identity.username, identity.displayName, identity.email ?? null, identity.provider, identity.subject, identity.role ?? 'interviewer', t, t);
  return { id, username: identity.username, display_name: identity.displayName, email: identity.email ?? null, provider: identity.provider, role: identity.role ?? 'interviewer' };
}

export function createSession(db: DB, user: User, req: FastifyRequest, reply: FastifyReply) {
  const token = randomBytes(32).toString('base64url');
  const t = now();
  const expires = t + config.sessionTtlHours * 3600_000;
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(t);
  db.prepare('INSERT INTO sessions (id_hash, user_id, created_at, expires_at, ip, user_agent) VALUES (?, ?, ?, ?, ?, ?)').run(
    sha256(token), user.id, t, expires, req.ip, String(req.headers['user-agent'] ?? '').slice(0, 300),
  );
  reply.setCookie(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: 'strict',
    path: '/',
    expires: new Date(expires),
  });
}

export function sessionUser(db: DB, token: string | undefined): User | undefined {
  if (!token) return undefined;
  const row = db
    .prepare(
      `SELECT u.id, u.username, u.display_name, u.email, u.provider, u.role FROM sessions s
       JOIN users u ON u.id = s.user_id WHERE s.id_hash = ? AND s.expires_at > ? AND u.disabled = 0`,
    )
    .get(sha256(token), now()) as User | undefined;
  return row ? { ...row } : undefined;
}

export function destroySession(db: DB, token: string | undefined, reply: FastifyReply) {
  if (token) db.prepare('DELETE FROM sessions WHERE id_hash = ?').run(sha256(token));
  reply.clearCookie(SESSION_COOKIE, { path: '/' });
}

/** Signs a user out everywhere (used when they are disabled, deleted or their password/role changes). */
export function destroyUserSessions(db: DB, userId: string, exceptToken?: string) {
  if (exceptToken) db.prepare('DELETE FROM sessions WHERE user_id = ? AND id_hash != ?').run(userId, sha256(exceptToken));
  else db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
}
