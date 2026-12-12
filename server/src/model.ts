import { z } from 'zod';
import type { DB } from './db.ts';
import { LANGUAGES, type Language } from './executor.ts';

export const LanguageSchema = z.enum(LANGUAGES);
const MAX_CODE = 200_000;
export const CodeSchema = z.string().max(MAX_CODE);

export const ProblemLanguagesSchema = z.partialRecord(
  LanguageSchema,
  z.object({ starter: CodeSchema.default(''), tests: CodeSchema.default('') }),
);
export type ProblemLanguages = z.infer<typeof ProblemLanguagesSchema>;

export const ProblemInputSchema = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().max(50_000).default(''),
  difficulty: z.enum(['easy', 'medium', 'hard']).default('medium'),
  testsVisible: z.boolean().default(false),
  languages: ProblemLanguagesSchema.default({}),
});
export type ProblemInput = z.infer<typeof ProblemInputSchema>;

export interface Problem extends ProblemInput {
  id: string;
  createdAt: number;
  updatedAt: number;
}

interface ProblemRow {
  id: string;
  title: string;
  description: string;
  difficulty: 'easy' | 'medium' | 'hard';
  languages: string;
  tests_visible: number;
  created_at: number;
  updated_at: number;
}

export function rowToProblem(r: ProblemRow): Problem {
  return {
    id: r.id,
    title: r.title,
    description: r.description,
    difficulty: r.difficulty,
    testsVisible: Boolean(r.tests_visible),
    languages: JSON.parse(r.languages),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export async function getProblem(db: DB, id: string): Promise<Problem | undefined> {
  const row = await db.get<ProblemRow>('SELECT * FROM problems WHERE id = ?', id);
  return row ? rowToProblem(row) : undefined;
}

export const DEFAULT_CODE: Record<Language, string> = {
  javascript: 'console.log("Hello, world!");\n',
  typescript: 'const greeting: string = "Hello, world!";\nconsole.log(greeting);\n',
  python: 'print("Hello, world!")\n',
  java: 'public class Main {\n    public static void main(String[] args) {\n        System.out.println("Hello, world!");\n    }\n}\n',
};

export interface PadRow {
  id: string;
  token: string;
  title: string;
  candidate_name: string;
  candidate_email: string;
  problem_id: string | null;
  problem: string | null;
  language: Language;
  codes: string;
  tests: string;
  notes: string;
  status: 'active' | 'ended';
  created_by: string | null;
  created_at: number;
  updated_at: number;
  ended_at: number | null;
  started_at: number | null;
}

export interface Pad {
  id: string;
  token: string;
  title: string;
  candidateName: string;
  candidateEmail: string;
  problemId: string | null;
  problem: Problem | null;
  language: Language;
  codes: Partial<Record<Language, string>>;
  /** Per-interview test overrides added by interviewers. */
  tests: Partial<Record<Language, string>>;
  notes: string;
  status: 'active' | 'ended';
  createdBy: string | null;
  createdAt: number;
  updatedAt: number;
  endedAt: number | null;
  /** First time the candidate joined. */
  startedAt: number | null;
}

export function rowToPad(r: PadRow): Pad {
  return {
    id: r.id,
    token: r.token,
    title: r.title,
    candidateName: r.candidate_name,
    candidateEmail: r.candidate_email,
    problemId: r.problem_id,
    problem: r.problem ? JSON.parse(r.problem) : null,
    language: r.language,
    codes: JSON.parse(r.codes),
    tests: JSON.parse(r.tests ?? '{}'),
    notes: r.notes,
    status: r.status,
    createdBy: r.created_by,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    endedAt: r.ended_at,
    startedAt: r.started_at ?? null,
  };
}

export function padLanguages(pad: Pad): Language[] {
  if (!pad.problem) return [...LANGUAGES];
  const langs = LANGUAGES.filter((l) => pad.problem!.languages[l]);
  return langs.length ? langs : [...LANGUAGES];
}

export function starterFor(pad: Pad, language: Language): string {
  return pad.problem?.languages[language]?.starter || DEFAULT_CODE[language];
}

export function codeFor(pad: Pad, language: Language): string {
  return pad.codes[language] ?? starterFor(pad, language);
}

export function testsFor(pad: Pad, language: Language): string {
  return pad.tests[language] ?? pad.problem?.languages[language]?.tests ?? '';
}

/** What a candidate is allowed to see. Never includes notes, hidden tests or internal ids. */
export function candidateView(pad: Pad) {
  const langs = padLanguages(pad);
  const testsVisible = Boolean(pad.problem?.testsVisible);
  return {
    title: pad.title,
    candidateName: pad.candidateName,
    status: pad.status,
    language: pad.language,
    languages: langs,
    code: codeFor(pad, pad.language),
    hasTests: Object.fromEntries(langs.map((l) => [l, Boolean(testsFor(pad, l).trim())])) as Partial<Record<Language, boolean>>,
    testsVisible,
    /** Test code, only when the problem makes tests visible to candidates. */
    tests: testsVisible ? (Object.fromEntries(langs.map((l) => [l, testsFor(pad, l)])) as Partial<Record<Language, string>>) : undefined,
    problem: pad.problem
      ? { title: pad.problem.title, description: pad.problem.description, difficulty: pad.problem.difficulty }
      : null,
  };
}

/** Staff view (admins and interviewers): everything, including all tests, notes and the candidate link. */
export function staffView(pad: Pad, publicOrigin: string, createdByName: string | null = null) {
  return {
    ...candidateView(pad),
    tests: Object.fromEntries(padLanguages(pad).map((l) => [l, testsFor(pad, l)])) as Partial<Record<Language, string>>,
    id: pad.id,
    candidateEmail: pad.candidateEmail,
    notes: pad.notes,
    problemId: pad.problemId,
    createdByName,
    createdAt: pad.createdAt,
    updatedAt: pad.updatedAt,
    endedAt: pad.endedAt,
    candidateUrl: `${publicOrigin}/pad/${pad.token}`,
  };
}
