import { randomBytes, randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { requireRole, requireStaff } from '../auth/routes.ts';
import { SESSION_COOKIE, sessionUser } from '../auth/sessions.ts';
import { now, type DB } from '../db.ts';
import type { Executor, Language } from '../executor.ts';
import {
  candidateView, CodeSchema, codeFor, getProblem, LanguageSchema, padLanguages, rowToPad, staffView, testsFor,
  type Pad, type PadRow,
} from '../model.ts';
import { Hub, type Role } from '../realtime.ts';

interface Deps {
  db: DB;
  executor: Executor;
  publicOrigin: (req: FastifyRequest) => string;
  isAllowedOrigin: (req: FastifyRequest) => boolean;
}

const TOKEN_RE = /^[A-Za-z0-9_-]{32,64}$/;

const RunBody = z.object({ mode: z.enum(['run', 'test']), language: LanguageSchema.optional() });

const ClientMessage = z.discriminatedUnion('t', [
  z.object({ t: z.literal('lang'), language: LanguageSchema }),
  z.object({ t: z.literal('hello'), name: z.string().trim().max(80) }),
  z.object({ t: z.literal('ping') }),
]);

export function padById(db: DB, id: string): Pad | undefined {
  const row = db.prepare('SELECT * FROM pads WHERE id = ?').get(id) as PadRow | undefined;
  return row ? rowToPad(row) : undefined;
}

export function padByToken(db: DB, token: string): Pad | undefined {
  if (!TOKEN_RE.test(token)) return undefined;
  const row = db.prepare('SELECT * FROM pads WHERE token = ?').get(token) as PadRow | undefined;
  return row ? rowToPad(row) : undefined;
}

function creatorName(db: DB, pad: Pad): string | null {
  if (!pad.createdBy) return null;
  const row = db.prepare('SELECT display_name FROM users WHERE id = ?').get(pad.createdBy) as { display_name: string } | undefined;
  return row?.display_name ?? null;
}

export async function padRoutes(app: FastifyInstance, deps: Deps) {
  const { db, executor } = deps;
  const inflight = new Set<string>();

  const hub = new Hub({
    load(padId) {
      const pad = padById(db, padId);
      if (!pad) return undefined;
      const codes: Record<string, string> = { ...pad.codes };
      if (codes[pad.language] === undefined) codes[pad.language] = codeFor(pad, pad.language);
      return { codes: codes as Record<string, string>, active: pad.status === 'active' };
    },
    save(padId, codes) {
      const pad = padById(db, padId);
      if (!pad) return;
      db.prepare('UPDATE pads SET codes = ?, updated_at = ? WHERE id = ?').run(JSON.stringify({ ...pad.codes, ...codes }), now(), padId);
    },
  });

  /** The code currently in the shared editor (live document first, then the database). */
  const currentCode = (pad: Pad, language: Language) => hub.text(pad.id, language) ?? codeFor(pad, language);

  async function runPad(pad: Pad, actor: Role, actorName: string, body: unknown, reply: FastifyReply) {
    const parsed = RunBody.safeParse(body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid request' });
    if (pad.status !== 'active') return reply.code(409).send({ error: 'This interview has ended.' });
    const language = parsed.data.language ?? pad.language;
    if (!padLanguages(pad).includes(language)) return reply.code(400).send({ error: 'language not allowed for this pad' });
    const code = currentCode(pad, language);
    // Tests always come from the server (problem snapshot or interviewer overrides), never from the client.
    const tests = testsFor(pad, language);
    if (parsed.data.mode === 'test' && !tests.trim()) return reply.code(400).send({ error: 'There are no tests for this language yet.' });
    if (inflight.has(pad.id)) return reply.code(429).send({ error: 'A run is already in progress for this pad.' });

    inflight.add(pad.id);
    hub.flush(pad.id);
    hub.broadcast(pad.id, { t: 'run', phase: 'start', mode: parsed.data.mode, language, actor, actorName });
    try {
      const result = await executor.execute({ language, mode: parsed.data.mode, code, tests });
      const run = { id: randomUUID(), mode: parsed.data.mode, language, actor, actorName, createdAt: now(), result };
      db.prepare(
        'INSERT INTO runs (id, pad_id, mode, language, actor, actor_name, status, code, result, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      ).run(run.id, pad.id, run.mode, language, actor, actorName, result.status, code, JSON.stringify(result), run.createdAt);
      hub.broadcast(pad.id, { t: 'run', phase: 'end', run });
      return { run };
    } catch (e) {
      hub.broadcast(pad.id, { t: 'run', phase: 'error', error: (e as Error).message });
      const status = (e as { statusCode?: number }).statusCode ?? 502;
      app.log.error(e, 'execution failed');
      return reply.code(status).send({ error: status === 503 ? 'The code runner is busy, please retry in a moment.' : 'The code runner is unavailable.' });
    } finally {
      inflight.delete(pad.id);
    }
  }

  // ------------------------------------------------------------------ staff API (admins + interviewers)
  await app.register(async (staff) => {
    staff.addHook('preHandler', requireStaff(db));

    staff.get<{ Querystring: { status?: string } }>('/api/pads', async (req) => {
      const status = req.query.status === 'ended' || req.query.status === 'active' ? req.query.status : null;
      const rows = db
        .prepare(
          `SELECT p.*, u.display_name AS creator FROM pads p LEFT JOIN users u ON u.id = p.created_by
           WHERE (? IS NULL OR p.status = ?) ORDER BY p.created_at DESC`,
        )
        .all(status, status) as unknown as (PadRow & { creator: string | null })[];
      return {
        pads: rows.map((r) => {
          const p = rowToPad(r);
          return {
            id: p.id, title: p.title, candidateName: p.candidateName, status: p.status, language: p.language,
            problemTitle: p.problem?.title ?? null, createdByName: r.creator, createdAt: p.createdAt, endedAt: p.endedAt,
          };
        }),
      };
    });

    const CreatePad = z.object({
      title: z.string().trim().max(200).optional(),
      candidateName: z.string().trim().max(200).default(''),
      candidateEmail: z.string().trim().max(320).default(''),
      problemId: z.string().max(100).nullish(),
      language: LanguageSchema.optional(),
    });

    staff.post('/api/pads', async (req, reply) => {
      const parsed = CreatePad.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: 'invalid request', details: parsed.error.issues });
      const b = parsed.data;
      const problem = b.problemId ? getProblem(db, b.problemId) : undefined;
      if (b.problemId && !problem) return reply.code(400).send({ error: 'problem not found' });
      const id = randomUUID();
      const token = randomBytes(32).toString('base64url');
      const t = now();
      const draft: Pad = {
        id, token, title: b.title || (b.candidateName ? `Interview with ${b.candidateName}` : 'Untitled interview'),
        candidateName: b.candidateName, candidateEmail: b.candidateEmail, problemId: problem?.id ?? null, problem: problem ?? null,
        language: 'javascript', codes: {}, tests: {}, notes: '', status: 'active', createdBy: req.user!.id,
        createdAt: t, updatedAt: t, endedAt: null,
      };
      const langs = padLanguages(draft);
      draft.language = b.language && langs.includes(b.language) ? b.language : langs[0]!;
      draft.codes[draft.language] = codeFor(draft, draft.language);
      db.prepare(
        `INSERT INTO pads (id, token, title, candidate_name, candidate_email, problem_id, problem, language, codes, notes, status, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '', 'active', ?, ?, ?)`,
      ).run(id, token, draft.title, draft.candidateName, draft.candidateEmail, draft.problemId, problem ? JSON.stringify(problem) : null,
        draft.language, JSON.stringify(draft.codes), req.user!.id, t, t);
      return reply.code(201).send({ pad: staffView(draft, deps.publicOrigin(req), req.user!.display_name) });
    });

    staff.get<{ Params: { id: string } }>('/api/pads/:id', async (req, reply) => {
      const pad = padById(db, req.params.id);
      if (!pad) return reply.code(404).send({ error: 'not found' });
      const runs = (db.prepare('SELECT id, mode, language, actor, actor_name, result, created_at FROM runs WHERE pad_id = ? ORDER BY created_at DESC LIMIT 30').all(pad.id) as unknown as {
        id: string; mode: string; language: string; actor: string; actor_name: string; result: string; created_at: number;
      }[]).map((r) => ({ id: r.id, mode: r.mode, language: r.language, actor: r.actor, actorName: r.actor_name, createdAt: r.created_at, result: JSON.parse(r.result) }));
      return { pad: staffView(pad, deps.publicOrigin(req), creatorName(db, pad)), runs };
    });

    const PatchPad = z.object({
      title: z.string().trim().min(1).max(200).optional(),
      candidateName: z.string().trim().max(200).optional(),
      candidateEmail: z.string().trim().max(320).optional(),
      notes: z.string().max(100_000).optional(),
      status: z.enum(['active', 'ended']).optional(),
    });

    staff.patch<{ Params: { id: string } }>('/api/pads/:id', async (req, reply) => {
      const parsed = PatchPad.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: 'invalid request' });
      const pad = padById(db, req.params.id);
      if (!pad) return reply.code(404).send({ error: 'not found' });
      const b = parsed.data;
      const t = now();
      const endedAt = b.status === 'ended' && pad.status !== 'ended' ? t : b.status === 'active' ? null : pad.endedAt;
      if (b.status === 'ended') hub.flush(pad.id);
      db.prepare(
        'UPDATE pads SET title = ?, candidate_name = ?, candidate_email = ?, notes = ?, status = ?, ended_at = ?, updated_at = ? WHERE id = ?',
      ).run(b.title ?? pad.title, b.candidateName ?? pad.candidateName, b.candidateEmail ?? pad.candidateEmail, b.notes ?? pad.notes,
        b.status ?? pad.status, endedAt, t, pad.id);
      if (b.status && b.status !== pad.status) {
        hub.setReadOnly(pad.id, b.status !== 'active');
        hub.broadcast(pad.id, { t: 'status', status: b.status });
      }
      if (b.notes !== undefined) hub.broadcast(pad.id, { t: 'notes', notes: b.notes, by: req.user!.display_name }, undefined, 'staff');
      const updated = padById(db, pad.id)!;
      return { pad: staffView(updated, deps.publicOrigin(req), creatorName(db, updated)) };
    });

    // Interviewers can add or change tests for this interview, live.
    const TestsBody = z.object({ language: LanguageSchema, tests: CodeSchema });
    staff.put<{ Params: { id: string } }>('/api/pads/:id/tests', async (req, reply) => {
      const parsed = TestsBody.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: 'invalid request' });
      const pad = padById(db, req.params.id);
      if (!pad) return reply.code(404).send({ error: 'not found' });
      if (!padLanguages(pad).includes(parsed.data.language)) return reply.code(400).send({ error: 'language not allowed for this pad' });
      pad.tests[parsed.data.language] = parsed.data.tests;
      db.prepare('UPDATE pads SET tests = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(pad.tests), now(), pad.id);
      const view = candidateView(pad);
      // Candidates learn whether tests exist (and see them only if the problem makes tests visible).
      hub.broadcast(pad.id, { t: 'tests', hasTests: view.hasTests, tests: view.tests, by: req.user!.display_name }, undefined, 'candidate');
      hub.broadcast(pad.id, { t: 'tests', hasTests: view.hasTests, tests: staffView(pad, '').tests, by: req.user!.display_name }, undefined, 'staff');
      return { tests: pad.tests[parsed.data.language], hasTests: view.hasTests };
    });

    staff.delete<{ Params: { id: string } }>('/api/pads/:id', { preHandler: requireRole('admin') }, async (req, reply) => {
      hub.kick(req.params.id);
      const res = db.prepare('DELETE FROM pads WHERE id = ?').run(req.params.id);
      if (res.changes === 0) return reply.code(404).send({ error: 'not found' });
      return { ok: true };
    });

    staff.post<{ Params: { id: string } }>('/api/pads/:id/run', async (req, reply) => {
      const pad = padById(db, req.params.id);
      if (!pad) return reply.code(404).send({ error: 'not found' });
      return runPad(pad, req.user!.role, req.user!.display_name, req.body, reply);
    });
  });

  // ------------------------------------------------------------------ candidate API (token = capability)
  app.get<{ Params: { token: string } }>('/api/c/:token', async (req, reply) => {
    const pad = padByToken(db, req.params.token);
    if (!pad) return reply.code(404).send({ error: 'Interview not found' });
    return { pad: { ...candidateView(pad), code: currentCode(pad, pad.language) } };
  });

  app.post<{ Params: { token: string } }>(
    '/api/c/:token/run',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute', keyGenerator: (req: FastifyRequest) => `run:${(req.params as { token: string }).token}` } } },
    async (req, reply) => {
      const pad = padByToken(db, req.params.token);
      if (!pad) return reply.code(404).send({ error: 'Interview not found' });
      return runPad(pad, 'candidate', pad.candidateName || 'Candidate', req.body, reply);
    },
  );

  // ------------------------------------------------------------------ realtime collaboration
  app.get<{ Querystring: { token?: string; padId?: string } }>('/api/ws', { websocket: true }, (socket, req) => {
    if (!deps.isAllowedOrigin(req)) return socket.close(4003, 'forbidden origin');
    let pad: Pad | undefined;
    let role: Role;
    let name = 'Candidate';
    if (req.query.padId) {
      const user = sessionUser(db, req.cookies[SESSION_COOKIE]);
      if (!user) return socket.close(4001, 'unauthorized');
      pad = padById(db, req.query.padId);
      role = user.role;
      name = user.display_name;
    } else {
      pad = req.query.token ? padByToken(db, req.query.token) : undefined;
      role = 'candidate';
      name = pad?.candidateName || 'Candidate';
    }
    if (!pad) return socket.close(4004, 'not found');
    const padId = pad.id;
    const client = hub.join(padId, socket, role, name);
    if (!client) return socket.close(4004, 'not found');
    socket.send(JSON.stringify({ t: 'state', language: pad.language, status: pad.status, you: client.id, role, name }));

    // Flood control. Yjs frames can't be dropped without desyncing, so a flooding client is disconnected
    // (it reconnects and resyncs).
    let budget = 200;
    const refill = setInterval(() => (budget = 200), 1000);
    socket.on('close', () => clearInterval(refill));

    socket.on('message', (raw: Buffer, isBinary: boolean) => {
      if (--budget < 0) return socket.close(4008, 'rate limited');
      if (isBinary) {
        if (!hub.handleBinary(padId, client, new Uint8Array(raw))) socket.close(4002, 'bad message');
        return;
      }
      let msg: z.infer<typeof ClientMessage>;
      try {
        const parsed = ClientMessage.safeParse(JSON.parse(raw.toString('utf8')));
        if (!parsed.success) return;
        msg = parsed.data;
      } catch {
        return;
      }
      if (msg.t === 'ping') return socket.send('{"t":"pong"}');
      if (msg.t === 'hello') {
        if (role === 'candidate' && msg.name) hub.rename(padId, client, msg.name);
        return;
      }
      const current = padById(db, padId);
      if (!current) return socket.close(4004, 'not found');
      if (current.status !== 'active' || !padLanguages(current).includes(msg.language)) return;
      if (msg.t === 'lang') {
        hub.ensureText(padId, msg.language, codeFor(current, msg.language));
        db.prepare('UPDATE pads SET language = ?, updated_at = ? WHERE id = ?').run(msg.language, now(), padId);
        hub.broadcast(padId, { t: 'lang', language: msg.language, by: client.name });
      }
    });
  });
}

