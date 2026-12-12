import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { requireRole, requireStaff } from '../auth/routes.ts';
import { now, type DB } from '../db.ts';
import { z } from 'zod';
import type { Executor } from '../executor.ts';
import { CodeSchema, getProblem, LanguageSchema, ProblemInputSchema, rowToProblem, type ProblemInput } from '../model.ts';

const TryBody = z.object({ language: LanguageSchema, mode: z.enum(['run', 'test']), code: CodeSchema, tests: CodeSchema.default('') });

export function insertProblem(db: DB, p: ProblemInput): string {
  const id = randomUUID();
  const t = now();
  db.prepare(
    'INSERT INTO problems (id, title, description, difficulty, languages, tests_visible, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(id, p.title, p.description, p.difficulty, JSON.stringify(p.languages), p.testsVisible ? 1 : 0, t, t);
  return id;
}

export async function problemRoutes(app: FastifyInstance, { db, executor }: { db: DB; executor: Executor }) {
  // Admins and interviewers can author problems and tests; only admins can delete them.
  app.addHook('preHandler', requireStaff(db));

  // Lets interviewers validate starter code / reference solutions against their tests (still sandboxed).
  app.post('/api/problems/try', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req, reply) => {
    const parsed = TryBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid request' });
    try {
      return { result: await executor.execute(parsed.data) };
    } catch (e) {
      req.log.error(e, 'execution failed');
      return reply.code(502).send({ error: 'The code runner is unavailable.' });
    }
  });

  app.get('/api/problems', async () => {
    const rows = db.prepare('SELECT * FROM problems ORDER BY updated_at DESC').all() as unknown as Parameters<typeof rowToProblem>[0][];
    return {
      problems: rows.map((r) => {
        const p = rowToProblem(r);
        return { id: p.id, title: p.title, difficulty: p.difficulty, languages: Object.keys(p.languages), updatedAt: p.updatedAt };
      }),
    };
  });

  app.post('/api/problems', async (req, reply) => {
    const parsed = ProblemInputSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid problem', details: parsed.error.issues });
    const id = insertProblem(db, parsed.data);
    return reply.code(201).send({ problem: getProblem(db, id) });
  });

  app.get<{ Params: { id: string } }>('/api/problems/:id', async (req, reply) => {
    const p = getProblem(db, req.params.id);
    if (!p) return reply.code(404).send({ error: 'not found' });
    return { problem: p };
  });

  app.put<{ Params: { id: string } }>('/api/problems/:id', async (req, reply) => {
    const parsed = ProblemInputSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid problem', details: parsed.error.issues });
    const p = parsed.data;
    const res = db
      .prepare('UPDATE problems SET title = ?, description = ?, difficulty = ?, languages = ?, tests_visible = ?, updated_at = ? WHERE id = ?')
      .run(p.title, p.description, p.difficulty, JSON.stringify(p.languages), p.testsVisible ? 1 : 0, now(), req.params.id);
    if (res.changes === 0) return reply.code(404).send({ error: 'not found' });
    return { problem: getProblem(db, req.params.id) };
  });

  app.delete<{ Params: { id: string } }>('/api/problems/:id', { preHandler: requireRole('admin') }, async (req, reply) => {
    const res = db.prepare('DELETE FROM problems WHERE id = ?').run(req.params.id);
    if (res.changes === 0) return reply.code(404).send({ error: 'not found' });
    return { ok: true };
  });
}
