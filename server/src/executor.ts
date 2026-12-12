import { config } from './config.ts';

export const LANGUAGES = ['javascript', 'typescript', 'python', 'java'] as const;
export type Language = (typeof LANGUAGES)[number];

export interface ExecutionResult {
  status: 'ok' | 'error' | 'timeout' | 'oom' | 'compile_error' | 'internal_error';
  exitCode: number | null;
  stdout: string;
  stderr: string;
  stdoutTruncated: boolean;
  stderrTruncated: boolean;
  timedOut: boolean;
  durationMs: number;
  tests: { name: string; passed: boolean; error?: string; durationMs?: number }[] | null;
}

export interface Executor {
  execute(req: { language: Language; mode: 'run' | 'test'; code: string; tests: string }): Promise<ExecutionResult>;
}

export class HttpExecutor implements Executor {
  async execute(req: { language: Language; mode: 'run' | 'test'; code: string; tests: string }): Promise<ExecutionResult> {
    const res = await fetch(`${config.executorUrl}/v1/execute`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${config.executorToken}` },
      body: JSON.stringify(req),
      signal: AbortSignal.timeout(120_000),
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      throw Object.assign(new Error(body.error ?? `executor returned ${res.status}`), { statusCode: res.status === 503 ? 503 : 502 });
    }
    return (await res.json()) as ExecutionResult;
  }
}
