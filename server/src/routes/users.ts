import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { hashPassword } from '../auth/password.ts';
import { PasswordSchema, requireRole, requireStaff } from '../auth/routes.ts';
import { destroyUserSessions } from '../auth/sessions.ts';
import { config } from '../config.ts';
import { now, type DB } from '../db.ts';

interface UserRow {
  id: string;
  username: string;
  display_name: string;
  provider: string;
  role: 'admin' | 'interviewer';
  disabled: number;
  created_at: number;
  last_login_at: number | null;
}

const toApi = (u: UserRow) => ({
  id: u.id, username: u.username, displayName: u.display_name, role: u.role, disabled: Boolean(u.disabled),
  managedByInfra: u.provider === 'password', createdAt: u.created_at, lastLoginAt: u.last_login_at,
});

const RoleSchema = z.enum(['admin', 'interviewer']);
const CreateUser = z.object({
  username: z.string().trim().min(2).max(64).regex(/^[a-zA-Z0-9._@-]+$/, 'Username may contain letters, digits and . _ @ -'),
  displayName: z.string().trim().min(1).max(100),
  role: RoleSchema.default('interviewer'),
  password: PasswordSchema,
});
const PatchUser = z.object({
  displayName: z.string().trim().min(1).max(100).optional(),
  role: RoleSchema.optional(),
  disabled: z.boolean().optional(),
  password: PasswordSchema.optional(),
});

/** User management: admins only. Interviewers can't manage accounts or anything infrastructure-related. */
export async function userRoutes(app: FastifyInstance, { db }: { db: DB }) {
  app.addHook('preHandler', requireStaff(db));
  app.addHook('preHandler', requireRole('admin'));

  const get = (id: string) => db.get<UserRow>('SELECT * FROM users WHERE id = ?', id);

  app.get('/api/users', async () => {
    const rows = await db.all<UserRow>('SELECT * FROM users ORDER BY role, username');
    return { users: rows.map(toApi) };
  });

  app.post('/api/users', async (req, reply) => {
    const parsed = CreateUser.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'invalid request' });
    const b = parsed.data;
    if (b.username.toLowerCase() === config.admin.username.toLowerCase()) return reply.code(409).send({ error: 'That username is reserved' });
    if (await db.get("SELECT 1 AS x FROM users WHERE provider = 'local' AND username = ?", b.username)) {
      return reply.code(409).send({ error: 'A user with that username already exists' });
    }
    const id = randomUUID();
    await db.run(
      "INSERT INTO users (id, username, display_name, provider, subject, role, password_hash, created_at) VALUES (?, ?, ?, 'local', ?, ?, ?, ?)",
      id, b.username, b.displayName, b.username, b.role, await hashPassword(b.password), now(),
    );
    req.log.info({ by: req.user!.username, created: b.username, role: b.role }, 'user created');
    return reply.code(201).send({ user: toApi((await get(id))!) });
  });

  app.patch<{ Params: { id: string } }>('/api/users/:id', async (req, reply) => {
    const parsed = PatchUser.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'invalid request' });
    const u = await get(req.params.id);
    if (!u) return reply.code(404).send({ error: 'not found' });
    if (u.provider === 'password') return reply.code(400).send({ error: 'This admin is managed by the infrastructure (env/secrets).' });
    const b = parsed.data;
    if (u.id === req.user!.id && (b.disabled || (b.role && b.role !== 'admin'))) {
      return reply.code(400).send({ error: "You can't disable or demote yourself." });
    }
    await db.run(
      'UPDATE users SET display_name = ?, role = ?, disabled = ? WHERE id = ?',
      b.displayName ?? u.display_name, b.role ?? u.role, b.disabled === undefined ? u.disabled : b.disabled ? 1 : 0, u.id,
    );
    if (b.password) await db.run('UPDATE users SET password_hash = ? WHERE id = ?', await hashPassword(b.password), u.id);
    if (b.password || b.disabled || (b.role && b.role !== u.role)) await destroyUserSessions(db, u.id);
    req.log.info({ by: req.user!.username, user: u.username, changes: Object.keys(b) }, 'user updated');
    return { user: toApi((await get(u.id))!) };
  });

  app.delete<{ Params: { id: string } }>('/api/users/:id', async (req, reply) => {
    const u = await get(req.params.id);
    if (!u) return reply.code(404).send({ error: 'not found' });
    if (u.provider === 'password') return reply.code(400).send({ error: 'This admin is managed by the infrastructure (env/secrets).' });
    if (u.id === req.user!.id) return reply.code(400).send({ error: "You can't delete yourself." });
    await db.run('DELETE FROM users WHERE id = ?', u.id);
    req.log.info({ by: req.user!.username, user: u.username }, 'user deleted');
    return { ok: true };
  });
}
