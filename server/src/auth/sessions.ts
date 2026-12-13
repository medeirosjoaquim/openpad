import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { config, ssoEnforced } from '../config.ts';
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
const USER_COLS = 'id, username, display_name, email, provider, role';

/** Finds or creates the user record for an authenticated identity (password today, OIDC later). */
export async function upsertUser(
  db: DB,
  identity: { provider: string; subject: string; username: string; displayName: string; email?: string; role?: StaffRole },
): Promise<User> {
  const existing = await db.get<User>(`SELECT ${USER_COLS} FROM users WHERE provider = ? AND subject = ?`, identity.provider, identity.subject);
  const t = now();
  if (existing) {
    await db.run('UPDATE users SET last_login_at = ?, display_name = ?, email = ? WHERE id = ?', t, identity.displayName, identity.email ?? null, existing.id);
    return { ...existing, display_name: identity.displayName, email: identity.email ?? null };
  }
  const id = randomUUID();
  const role = identity.role ?? 'interviewer';
  await db.run(
    'INSERT INTO users (id, username, display_name, email, provider, subject, role, created_at, last_login_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    id, identity.username, identity.displayName, identity.email ?? null, identity.provider, identity.subject, role, t, t,
  );
  return { id, username: identity.username, display_name: identity.displayName, email: identity.email ?? null, provider: identity.provider, role };
}

export async function createSession(db: DB, user: User, req: FastifyRequest, reply: FastifyReply) {
  const token = randomBytes(32).toString('base64url');
  const t = now();
  const expires = t + config.sessionTtlHours * 3600_000;
  await db.run('DELETE FROM sessions WHERE expires_at < ?', t);
  await db.run(
    'INSERT INTO sessions (id_hash, user_id, created_at, expires_at, ip, user_agent) VALUES (?, ?, ?, ?, ?, ?)',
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

export async function sessionUser(db: DB, token: string | undefined): Promise<User | undefined> {
  if (!token) return undefined;
  const row = await db.get<User>(
    `SELECT u.id, u.username, u.display_name, u.email, u.provider, u.role FROM sessions s
     JOIN users u ON u.id = s.user_id WHERE s.id_hash = ? AND s.expires_at > ? AND u.disabled = 0`,
    sha256(token), now(),
  );
  // With SSO enforced, in-app password accounts lose access immediately, including open sessions.
  if (!row || (row.provider === 'local' && ssoEnforced())) return undefined;
  return { ...row };
}

export async function destroySession(db: DB, token: string | undefined, reply: FastifyReply) {
  if (token) await db.run('DELETE FROM sessions WHERE id_hash = ?', sha256(token));
  reply.clearCookie(SESSION_COOKIE, { path: '/' });
}

/** Signs a user out everywhere (used when they are disabled, deleted or their password/role changes). */
export async function destroyUserSessions(db: DB, userId: string, exceptToken?: string) {
  if (exceptToken) await db.run('DELETE FROM sessions WHERE user_id = ? AND id_hash != ?', userId, sha256(exceptToken));
  else await db.run('DELETE FROM sessions WHERE user_id = ?', userId);
}
