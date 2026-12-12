import Fastify from 'fastify';
import { timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { DockerBackend } from './backends/docker.ts';
import { FirecrackerBackend } from './backends/firecracker.ts';
import type { Backend } from './backends/types.ts';
import { config } from './config.ts';
import { LANGUAGES, LIMITS } from './languages.ts';
import { parseOutput, preparePayload, type ExecutionResult } from './protocol.ts';

const backend: Backend = config.backend === 'firecracker' ? new FirecrackerBackend() : new DockerBackend();

// --- simple semaphore with bounded queue -------------------------------------------------------
let running = 0;
const waiters: (() => void)[] = [];
async function acquire(): Promise<() => void> {
  if (running >= config.maxConcurrency) {
    if (waiters.length >= config.maxQueue) throw Object.assign(new Error('Executor is busy, try again shortly'), { statusCode: 503 });
    await new Promise<void>((resolve) => waiters.push(resolve));
  }
  running++;
  return () => {
    running--;
    waiters.shift()?.();
  };
}

const ExecuteBody = z.object({
  language: z.enum(LANGUAGES as [string, ...string[]]),
  mode: z.enum(['run', 'test']),
  code: z.string(),
  tests: z.string().default(''),
});

const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? 'info' }, bodyLimit: config.maxCodeBytes * 2 + 4096 });

const expected = Buffer.from(`Bearer ${config.token}`);
app.addHook('onRequest', async (req, reply) => {
  if (req.url === '/healthz') return;
  const got = Buffer.from(req.headers.authorization ?? '');
  if (got.length !== expected.length || !timingSafeEqual(got, expected)) {
    return reply.code(401).send({ error: 'unauthorized' });
  }
});

app.get('/healthz', async () => ({ ok: true, backend: backend.name, running, queued: waiters.length }));

app.post('/v1/execute', async (req, reply) => {
  const parsed = ExecuteBody.safeParse(req.body);
  if (!parsed.success) return reply.code(400).send({ error: 'invalid request', details: parsed.error.issues });
  const { language, mode, code, tests } = parsed.data as z.infer<typeof ExecuteBody> & { language: (typeof LANGUAGES)[number] };
  if (Buffer.byteLength(code) > config.maxCodeBytes || Buffer.byteLength(tests) > config.maxCodeBytes) {
    return reply.code(413).send({ error: 'code too large' });
  }

  const release = await acquire();
  const started = Date.now();
  try {
    const limits = LIMITS[language];
    const payload = preparePayload(language, mode, code, tests);
    const raw = await backend.run(limits, payload.tar, (payload.timeoutSec + 15) * 1000);
    const durationMs = Date.now() - started;
    let result: ExecutionResult = parseOutput(raw.stdout, payload.nonce, mode, durationMs);
    if (raw.oomKilled) {
      result = { ...result, status: 'oom', stderr: result.stderr + `\n[openpad] Process killed: memory limit (${limits.memoryMb} MB) exceeded.` };
    } else if (result.timedOut) {
      result = { ...result, stderr: result.stderr + `\n[openpad] Process killed: time limit (${limits.timeoutSec}s) exceeded.` };
    } else if (raw.killedByWatchdog) {
      result = { ...result, status: 'timeout', timedOut: true, stderr: result.stderr + '\n[openpad] Sandbox killed by watchdog.' };
    } else if (result.status === 'error' && result.exitCode === 137) {
      result = { ...result, status: 'oom', stderr: result.stderr + `\n[openpad] Process killed (likely memory limit of ${limits.memoryMb} MB).` };
    }
    req.log.info({ language, mode, status: result.status, durationMs }, 'execution finished');
    return result;
  } catch (e) {
    req.log.error(e, 'execution failed');
    const status = (e as { statusCode?: number }).statusCode ?? 500;
    return reply.code(status).send({ error: status === 503 ? (e as Error).message : 'execution failed' });
  } finally {
    release();
  }
});

await backend.init();
await app.listen({ port: config.port, host: config.host });
app.log.info(`executor ready (backend=${backend.name}${config.runtime ? `, runtime=${config.runtime}` : ''})`);
