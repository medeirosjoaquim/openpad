// Proves every sample exercise works in every language, inside the real sandbox:
//   - the reference solution passes every test
//   - the starter code compiles/loads, registers every test, and does not pass them all
//   - the starter's main program runs
// Requires Docker + runner images (or EXECUTOR_BACKEND=firecracker + microVM assets).
import assert from 'node:assert/strict';
import { before, describe, it } from 'node:test';
import { SAMPLE_PROBLEMS, SAMPLE_SOLUTIONS } from '../../server/src/samples.ts';
import { DockerBackend } from '../src/backends/docker.ts';
import { FirecrackerBackend } from '../src/backends/firecracker.ts';
import { LANGUAGES, LIMITS, type Language, type Mode } from '../src/languages.ts';
import { parseOutput, preparePayload } from '../src/protocol.ts';

/** The interview-grade exercises ship with exactly 20 tests per language. */
const TWENTY_TEST_PROBLEMS = ['Stock Profit', 'Count Islands', 'Trapping Rain Water'];
const backend = process.env.EXECUTOR_BACKEND === 'firecracker' ? new FirecrackerBackend() : new DockerBackend();

async function run(language: Language, mode: Mode, code: string, tests: string) {
  const p = preparePayload(language, mode, code, tests);
  const raw = await backend.run(LIMITS[language], p.tar, (p.timeoutSec + 15) * 1000);
  return parseOutput(raw.stdout, p.nonce, mode, 0);
}

before(async () => {
  await backend.init();
});

for (const problem of SAMPLE_PROBLEMS) {
  describe(`exercise: ${problem.title}`, { concurrency: 4 }, () => {
    it('is offered in every language', () => {
      assert.deepEqual(Object.keys(problem.languages).sort(), [...LANGUAGES].sort());
    });

    for (const language of LANGUAGES) {
      const entry = problem.languages[language]!;
      const solution = SAMPLE_SOLUTIONS[problem.title]?.[language];

      it(`${language}: reference solution passes all tests`, async () => {
        assert.ok(solution, `missing reference solution for ${problem.title} / ${language}`);
        const r = await run(language, 'test', solution, entry.tests);
        assert.ok(r.tests && r.tests.length > 0, `no test results:\n${r.stderr}`);
        if (TWENTY_TEST_PROBLEMS.includes(problem.title)) assert.equal(r.tests.length, 20, 'expected 20 tests');
        const failed = r.tests.filter((t) => !t.passed);
        assert.deepEqual(failed, [], `failing tests:\n${JSON.stringify(failed, null, 2)}\n${r.stderr}`);
      });

      it(`${language}: starter compiles, registers every test and fails them`, async () => {
        const [ref, starter] = await Promise.all([
          run(language, 'test', solution!, entry.tests),
          run(language, 'test', entry.starter, entry.tests),
        ]);
        assert.notEqual(starter.status, 'compile_error', starter.stderr);
        assert.notEqual(starter.status, 'internal_error', starter.stderr);
        assert.equal(starter.tests?.length, ref.tests?.length, `starter registered ${starter.tests?.length} tests, reference ${ref.tests?.length}\n${starter.stderr}`);
        assert.ok(starter.tests!.some((t) => !t.passed), 'the unsolved starter should not pass every test');
      });

      it(`${language}: starter program runs`, async () => {
        const r = await run(language, 'run', entry.starter, '');
        assert.equal(r.status, 'ok', `${r.status}\n${r.stderr}`);
      });
    }
  });
}
