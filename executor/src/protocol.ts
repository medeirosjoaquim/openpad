import { randomBytes } from 'node:crypto';
import { buildPlan, LIMITS, type Language, type Mode } from './languages.ts';
import { createTar } from './tar.ts';

export interface TestResult {
  name: string;
  passed: boolean;
  error?: string;
  durationMs?: number;
}

export interface ExecutionResult {
  status: 'ok' | 'error' | 'timeout' | 'oom' | 'compile_error' | 'internal_error';
  exitCode: number | null;
  stdout: string;
  stderr: string;
  stdoutTruncated: boolean;
  stderrTruncated: boolean;
  timedOut: boolean;
  durationMs: number;
  tests: TestResult[] | null;
}

export interface Payload {
  nonce: string;
  tar: Buffer;
  timeoutSec: number;
}

export function preparePayload(language: Language, mode: Mode, code: string, tests: string): Payload {
  const nonce = 'OPx' + randomBytes(24).toString('hex');
  const plan = buildPlan(language, mode, code, tests);
  const timeoutSec = LIMITS[language].timeoutSec;
  const tar = createTar({
    ...plan.files,
    '.op/nonce': nonce,
    '.op/timeout': String(timeoutSec),
    '.op/run': plan.run,
  });
  return { nonce, tar, timeoutSec };
}

/** Parses the sectioned stdout produced by runners/run.sh. */
export function parseOutput(raw: string, nonce: string, mode: Mode, durationMs: number): ExecutionResult {
  const sections: Record<string, string> = {};
  const re = new RegExp(`\\n${nonce}:(out|err|res|meta)\\n`, 'g');
  const marks: { name: string; start: number; end: number }[] = [];
  for (let m = re.exec(raw); m; m = re.exec(raw)) marks.push({ name: m[1]!, start: m.index, end: m.index + m[0].length });
  for (let i = 0; i < marks.length; i++) {
    const cur = marks[i]!;
    const next = marks[i + 1];
    if (!(cur.name in sections)) sections[cur.name] = raw.slice(cur.end, next ? next.start : raw.length);
  }
  if (!('meta' in sections)) {
    return {
      status: 'internal_error', exitCode: null, stdout: '', durationMs, timedOut: false, tests: null,
      stderr: 'Sandbox did not return a valid response.\n' + raw.slice(0, 2000),
      stdoutTruncated: false, stderrTruncated: false,
    };
  }
  const meta: Record<string, string> = {};
  for (const line of sections.meta!.split('\n')) {
    const i = line.indexOf('=');
    if (i > 0) meta[line.slice(0, i)] = line.slice(i + 1).trim();
  }
  const exitCode = Number(meta.exit ?? NaN);
  const timedOut = meta.timeout === '1';
  const stdout = sections.out ?? '';
  const stderr = sections.err ?? '';

  let tests: TestResult[] | null = null;
  if (mode === 'test') {
    tests = [];
    for (const line of (sections.res ?? '').split('\n')) {
      if (!line.trim()) continue;
      try {
        const r = JSON.parse(line);
        if (r && typeof r.name === 'string' && typeof r.passed === 'boolean') {
          tests.push({
            name: r.name.slice(0, 500),
            passed: r.passed,
            error: typeof r.error === 'string' ? r.error.slice(0, 4000) : undefined,
            durationMs: typeof r.durationMs === 'number' ? r.durationMs : undefined,
          });
        }
      } catch {
        // ignore malformed lines
      }
    }
  }

  let status: ExecutionResult['status'] = 'ok';
  if (timedOut) status = 'timeout';
  else if (exitCode === 100) status = 'compile_error';
  else if (exitCode !== 0) status = 'error';

  return {
    status,
    exitCode: Number.isFinite(exitCode) ? exitCode : null,
    stdout,
    stderr,
    stdoutTruncated: Number(meta.outbytes ?? 0) > Buffer.byteLength(stdout),
    stderrTruncated: Number(meta.errbytes ?? 0) > Buffer.byteLength(stderr),
    timedOut,
    durationMs,
    tests,
  };
}
