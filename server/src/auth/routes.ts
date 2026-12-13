import { activity } from '../activity.ts';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { config, ssoEnforced } from '../config.ts';
import { now, type DB } from '../db.ts';
import { isSsoInfraAdmin } from './oidc.ts';
import { hashPassword, safeEqual, verifyPassword } from './password.ts';
import { verifyTotp } from './totp.ts';
import {
  createSession, destroySession, destroyUserSessions, SESSION_COOKIE, sessionUser, upsertUser, type StaffRole, type User,
} from './sessions.ts';

// A real scrypt hash of a random value, verified when the username is unknown so that
// response timing does not reveal valid usernames.
const DUMMY_HASH = 'scrypt:32768:8:1:AAAAAAAAAAAAAAAAAAAAAA==:' + Buffer.alloc(64).toString('base64');

const LoginBody = z.object({
  username: z.string().min(1).max(200),
  password: z.string().min(1).max(1000),
  /** 6-digit authenticator code, required for the infra admin when ADMIN_TOTP_SECRET is set. */
  totp: z.string().trim().max(10).optional(),
});
export const PasswordSchema = z.string().min(12, 'Password must be at least 12 characters').max(1000);

/** Any signed-in staff member (admin or interviewer). */
export function requireStaff(db: DB) {
  return async (req: FastifyRequest, reply: FastifyReply) => {
    const user = await sessionUser(db, req.cookies[SESSION_COOKIE]);
    if (!user) return reply.code(401).send({ error: 'unauthorized' });
    req.user = user;
    activity.touch();
  };
}

/** Use after requireStaff: restricts a route to the given roles. */
export function requireRole(...roles: StaffRole[]) {
  return async (req: FastifyRequest, reply: FastifyReply) => {
    if (!req.user || !roles.includes(req.user.role)) return reply.code(403).send({ error: 'You do not have permission to do this.' });
  };
}

export const publicUser = (u: User) => ({
  id: u.id, username: u.username, displayName: u.display_name, role: u.role, email: u.email,
  /** "password" (infra admin), "local" (password set in the app) or "oidc" (single sign-on). */
  provider: u.provider,
  /** The infrastructure-provisioned admins (ADMIN_USERNAME, OIDC_ADMIN_EMAILS) are configured in env/secrets, not in the app. */
  managedByInfra: u.provider === 'password' || isSsoInfraAdmin(u),
});

interface LocalUserRow {
  id: string;
  password_hash: string | null;
  disabled: number;
}

export async function authRoutes(app: FastifyInstance, { db }: { db: DB }) {
  app.get('/api/auth/providers', async () => ({
    providers: config.authProviders
      .filter((id) => id === 'password' || id === 'oidc')
      .map((id) => ({ id, label: id === 'password' ? 'Username & password' : `Sign in with ${config.oidc.label}` })),
    /** "infra-admin": staff must use SSO; the password form is only the infrastructure admin's break-glass login. */
    passwordLogin: config.passwordLogin,
  }));

  app.post(
    '/api/auth/login',
    { config: { rateLimit: { max: 10, timeWindow: '15 minutes' } } },
    async (req, reply) => {
      if (!config.authProviders.includes('password')) return reply.code(404).send({ error: 'password login disabled' });
      const parsed = LoginBody.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: 'invalid request' });
      const { username, password, totp } = parsed.data;

      let user: User | undefined;
      let totpStepForNewAdmin: number | null = null;
      if (safeEqual(username, config.admin.username)) {
        // Bootstrap admin: credentials provisioned by the infrastructure.
        const ok = config.admin.passwordHash
          ? await verifyPassword(password, config.admin.passwordHash)
          : Boolean(config.admin.password) && safeEqual(password, config.admin.password!);
        if (ok && config.admin.totpSecret) {
          // Second factor. Only asked for after a correct password, so it reveals nothing to a guesser.
          if (!totp) return reply.code(401).send({ error: 'Enter the 6-digit code from your authenticator app.', totpRequired: true });
          const step = verifyTotp(config.admin.totpSecret, totp);
          const row = await db.get<{ id: string }>("SELECT id FROM users WHERE provider = 'password' AND subject = ?", username);
          // Single use: the step must be newer than the last accepted one (atomic, so two parallel logins can't share a code).
          const fresh = step !== null && (!row || (await db.run(
            'UPDATE users SET totp_last_step = ? WHERE id = ? AND (totp_last_step IS NULL OR totp_last_step < ?)', step, row.id, step,
          )).changes === 1);
          if (!fresh) {
            req.log.warn({ ip: req.ip }, 'failed login: bad authenticator code');
            return reply.code(401).send({ error: 'Invalid authenticator code.', totpRequired: true });
          }
          if (!row) totpStepForNewAdmin = step;
        }
        if (ok) {
          user = await upsertUser(db, { provider: 'password', subject: username, username, displayName: username, role: 'admin' });
          if (totpStepForNewAdmin !== null) await db.run('UPDATE users SET totp_last_step = ? WHERE id = ?', totpStepForNewAdmin, user.id);
          await db.run("UPDATE users SET role = 'admin', disabled = 0 WHERE id = ?", user.id);
          user.role = 'admin';
        }
      } else if (ssoEnforced()) {
        // SSO is enforced: in-app passwords are off. Same work and answer as a wrong password.
        await verifyPassword(password, DUMMY_HASH);
      } else {
        // Accounts created by an admin in the app.
        const row = await db.get<LocalUserRow>("SELECT id, password_hash, disabled FROM users WHERE provider = 'local' AND username = ?", username);
        const ok = await verifyPassword(password, row?.password_hash ?? DUMMY_HASH);
        if (row && ok && !row.disabled) {
          await db.run('UPDATE users SET last_login_at = ? WHERE id = ?', now(), row.id);
          user = await db.get<User>('SELECT id, username, display_name, email, provider, role FROM users WHERE id = ?', row.id);
        }
      }
      if (!user) {
        req.log.warn({ ip: req.ip }, 'failed login');
        return reply.code(401).send({ error: 'Invalid username or password' });
      }
      await createSession(db, user, req, reply);
      // breakGlass: the infrastructure admin signed in (alert on this in production; it should be rare).
      req.log.info({ user: user.username, role: user.role, ip: req.ip, breakGlass: user.provider === 'password' }, 'login');
      return { user: publicUser(user) };
    },
  );

  app.post('/api/auth/logout', async (req, reply) => {
    await destroySession(db, req.cookies[SESSION_COOKIE], reply);
    return { ok: true };
  });

  app.get('/api/auth/me', async (req, reply) => {
    const user = await sessionUser(db, req.cookies[SESSION_COOKIE]);
    if (!user) return reply.code(401).send({ error: 'unauthorized' });
    return { user: publicUser(user) };
  });

  const ChangePassword = z.object({ currentPassword: z.string().min(1).max(1000), newPassword: PasswordSchema });
  app.post('/api/auth/password', { config: { rateLimit: { max: 10, timeWindow: '15 minutes' } } }, async (req, reply) => {
    const token = req.cookies[SESSION_COOKIE];
    const user = await sessionUser(db, token);
    if (!user) return reply.code(401).send({ error: 'unauthorized' });
    if (user.provider === 'oidc') return reply.code(400).send({ error: 'This account signs in with single sign-on and has no password here.' });
    if (user.provider !== 'local') return reply.code(400).send({ error: 'This account is managed by the infrastructure (ADMIN_PASSWORD_HASH).' });
    const parsed = ChangePassword.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'invalid request' });
    const row = await db.get<{ password_hash: string | null }>('SELECT password_hash FROM users WHERE id = ?', user.id);
    if (!(await verifyPassword(parsed.data.currentPassword, row?.password_hash ?? DUMMY_HASH))) {
      return reply.code(400).send({ error: 'Current password is incorrect' });
    }
    await db.run('UPDATE users SET password_hash = ? WHERE id = ?', await hashPassword(parsed.data.newPassword), user.id);
    await destroyUserSessions(db, user.id, token);
    return { ok: true };
  });
}
