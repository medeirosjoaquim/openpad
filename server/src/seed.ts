import type { DB } from './db.ts';
import { rowToProblem } from './model.ts';
import { insertProblem } from './routes/problems.ts';
import { SAMPLE_PROBLEMS } from './samples.ts';

/**
 * Seeds the sample problems.
 *  - A sample this install has never seen is inserted (unless a problem with that title already exists).
 *  - A sample it has seen is never re-created if an admin deleted it.
 *  - Existing samples gain languages added in newer versions, without touching interviewer edits.
 */
export async function seedSamples(db: DB) {
  const seeded = new Set((await db.all<{ title: string }>('SELECT title FROM seeded_samples')).map((r) => r.title));
  for (const sample of SAMPLE_PROBLEMS) {
    const row = await db.get<Parameters<typeof rowToProblem>[0]>('SELECT * FROM problems WHERE title = ?', sample.title);
    if (!row) {
      if (!seeded.has(sample.title)) await insertProblem(db, sample);
    } else {
      const p = rowToProblem(row);
      const missing = Object.entries(sample.languages).filter(([lang]) => !(lang in p.languages));
      if (missing.length) {
        const languages = { ...p.languages, ...Object.fromEntries(missing) };
        await db.run('UPDATE problems SET languages = ?, updated_at = ? WHERE id = ?', JSON.stringify(languages), Date.now(), p.id);
      }
    }
    if (!seeded.has(sample.title)) await db.run('INSERT INTO seeded_samples (title, seeded_at) VALUES (?, ?)', sample.title, Date.now());
  }
}
