import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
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
  /** Per-run secret that signs test result lines (see languages.ts). */
  resultKey: string;
  tar: Buffer;
  timeoutSec: number;
}

export function preparePayload(language: Language, mode: Mode, code: string, tests: string): Payload {
  const nonce = 'OPx' + randomBytes(24).toString('hex');
  const resultKey = randomBytes(32).toString('hex');
  const plan = buildPlan(language, mode, code, tests, resultKey);
  const timeoutSec = LIMITS[language].timeoutSec;
  const tar = createTar({
    ...plan.files,
    '.op/nonce': nonce,
    '.op/timeout': String(timeoutSec),
    '.op/run': plan.run,
  });
  return { nonce, resultKey, tar, timeoutSec };
}

/** Parses the sectioned stdout produced by runners/run.sh. */
export function parseOutput(raw: string, payload: Pick<Payload, 'nonce' | 'resultKey'>, mode: Mode, durationMs: number): ExecutionResult {
  const { nonce } = payload;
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
    const v = verifiedTests(sections.res ?? '', payload.resultKey);
    tests = v.tests;
    // A clean exit always leaves at least the harness's first signed line. None at all means the program
    // exited before the tests started, or erased the results (e.g. truncated fd 3).
    if (!v.started && exitCode === 0 && !timedOut) tests.push({ name: '(no test results)', passed: false, error: NO_RESULT });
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

const MAX_TESTS = 1000;
export const NO_RESULT = 'No result: the program exited or stopped the test run before this test finished.';

/**
 * Reads the signed result lines ("<hex HMAC-SHA256(key, json)> <json>") written by the harness. Lines
 * without a valid signature are ignored, so the candidate's code can't add results of its own by
 * writing to fd 3. Tests that were announced (plan) but never reported count as failed, and so does a
 * run that stopped before its "done" line, so exiting early can't hide failures.
 */
function verifiedTests(section: string, key: string): { tests: TestResult[]; started: boolean } {
  let plan: string[] | null = null;
  let done = false;
  let started = false;
  const byIndex = new Map<number, TestResult>();
  for (const line of section.split('\n')) {
    if (line.length < 66 || line[64] !== ' ') continue;
    const json = line.slice(65);
    const got = Buffer.from(line.slice(0, 64), 'hex');
    const want = createHmac('sha256', key).update(json).digest();
    if (got.length !== want.length || !timingSafeEqual(got, want)) continue;
    let r: unknown;
    try {
      r = JSON.parse(json);
    } catch {
      continue;
    }
    if (!r || typeof r !== 'object') continue;
    const o = r as Record<string, unknown>;
    started = true;
    if (Array.isArray(o.plan)) {
      if (plan === null) plan = o.plan.slice(0, MAX_TESTS).map((n) => String(n).slice(0, 500));
    } else if (o.start === true) {
      // Java: the suite started (it has no plan up front).
    } else if (typeof o.done === 'number') {
      done = true;
    } else if (Number.isInteger(o.i) && (o.i as number) >= 0 && (o.i as number) < MAX_TESTS && typeof o.name === 'string' && typeof o.passed === 'boolean') {
      const i = o.i as number;
      if (byIndex.has(i) || (plan && i >= plan.length)) continue;
      byIndex.set(i, {
        name: (plan?.[i] ?? o.name).slice(0, 500),
        passed: o.passed,
        error: typeof o.error === 'string' ? o.error.slice(0, 4000) : undefined,
        durationMs: typeof o.durationMs === 'number' ? o.durationMs : undefined,
      });
    }
  }
  const count = plan ? plan.length : byIndex.size ? Math.max(...byIndex.keys()) + 1 : 0;
  const tests: TestResult[] = [];
  for (let i = 0; i < count; i++) {
    tests.push(byIndex.get(i) ?? { name: plan?.[i] ?? `test #${i + 1}`, passed: false, error: NO_RESULT });
  }
  // Java registers tests as it runs them (no plan): a run that started but never finished gets an explicit failure.
  if (!plan && !done && started) tests.push({ name: '(test run did not finish)', passed: false, error: NO_RESULT });
  return { tests, started };
}
