import type { DB } from './db.ts';
import { rowToProblem } from './model.ts';
import { insertProblem } from './routes/problems.ts';
import { SAMPLE_PROBLEMS } from './samples.ts';

/**
 * First start: insert the sample exercises. Later starts: add languages that newer versions of a
 * sample gained (e.g. TypeScript) without touching anything an interviewer edited.
 */
export async function seedSamples(db: DB) {
  const row = await db.get<{ n: number }>('SELECT COUNT(*) AS n FROM problems');
  if (Number(row?.n ?? 0) === 0) {
    for (const p of SAMPLE_PROBLEMS) await insertProblem(db, p);
    return;
  }
  for (const sample of SAMPLE_PROBLEMS) {
    const existing = await db.get<Parameters<typeof rowToProblem>[0]>('SELECT * FROM problems WHERE title = ?', sample.title);
    if (!existing) continue;
    const p = rowToProblem(existing);
    const missing = Object.entries(sample.languages).filter(([lang]) => !(lang in p.languages));
    if (!missing.length) continue;
    const languages = { ...p.languages, ...Object.fromEntries(missing) };
    await db.run('UPDATE problems SET languages = ?, updated_at = ? WHERE id = ?', JSON.stringify(languages), Date.now(), p.id);
  }
}
