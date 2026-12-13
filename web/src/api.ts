export type Language = 'javascript' | 'typescript' | 'python' | 'java';
export const LANGUAGE_LABELS: Record<Language, string> = {
  javascript: 'JavaScript',
  typescript: 'TypeScript',
  python: 'Python 3',
  java: 'Java',
};
export const ALL_LANGUAGES = Object.keys(LANGUAGE_LABELS) as Language[];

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

export type Role = 'admin' | 'interviewer' | 'candidate';

export interface Run {
  id: string;
  mode: 'run' | 'test';
  language: Language;
  actor: Role;
  actorName?: string;
  createdAt: number;
  result: ExecutionResult;
}

export interface PadProblem {
  title: string;
  description: string;
  difficulty: string;
}

export interface CandidatePad {
  title: string;
  candidateName: string;
  status: 'active' | 'ended';
  language: Language;
  languages: Language[];
  code: string;
  hasTests: Partial<Record<Language, boolean>>;
  testsVisible: boolean;
  /** Test code: always present for staff; for candidates only when tests are visible. */
  tests?: Partial<Record<Language, string>>;
  problem: PadProblem | null;
}

export interface StaffPad extends CandidatePad {
  id: string;
  candidateEmail: string;
  notes: string;
  problemId: string | null;
  createdByName: string | null;
  createdAt: number;
  updatedAt: number;
  endedAt: number | null;
  candidateUrl: string;
}

export interface ProblemLanguage {
  starter: string;
  tests: string;
}

export interface Problem {
  id: string;
  title: string;
  description: string;
  difficulty: 'easy' | 'medium' | 'hard';
  testsVisible: boolean;
  languages: Partial<Record<Language, ProblemLanguage>>;
}

export class ApiError extends Error {
  status: number;
  /** The full JSON error body (e.g. { totpRequired: true }). */
  data: Record<string, unknown>;
  constructor(status: number, message: string, data: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(path, {
    method: init.method ?? 'GET',
    credentials: 'same-origin',
    headers: {
      'x-openpad': '1',
      ...(init.body !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, (data as { error?: string }).error ?? `Request failed (${res.status})`, data as Record<string, unknown>);
  return data as T;
}

export interface StaffUser {
  id: string;
  username: string;
  displayName: string;
  role: 'admin' | 'interviewer';
  email: string | null;
  /** password = infra admin, local = app password, oidc = single sign-on */
  provider: 'password' | 'local' | 'oidc';
  managedByInfra: boolean;
}
