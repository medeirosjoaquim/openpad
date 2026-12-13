process.env.EXECUTOR_TOKEN ??= 'test-token-test-token-test-token';

// Property tests for the signed test-result protocol (protocol.ts). The candidate's code shares fd 3
// with the harness, so anything it writes there lands in the same section as the real results. These
// properties check that, whatever it writes, it can't turn a failing or missing test into a pass.

import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import { describe } from 'node:test';
import { gen, property, type Gen } from '@anomaly/tear/pbt';
import { propTest } from '@anomaly/tear/pbt/node';
import { NO_RESULT, parseOutput } from '../src/protocol.ts';

const sign = (o: unknown, k: string) => {
  const json = JSON.stringify(o);
  return `${createHmac('sha256', k).update(json).digest('hex')} ${json}`;
};
const output = (n: string, res: string, exit: number, timedOut = false) =>
  `\n${n}:out\n\n${n}:err\n\n${n}:res\n${res}\n${n}:meta\nexit=${exit}\ntimeout=${timedOut ? 1 : 0}\noutbytes=0\nerrbytes=0\n`;

type Outcome = 'pass' | 'fail' | 'missing';
/** What the harness really wrote: a plan (JS/TS/Python) or none (Java), each test's outcome, and whether it finished. */
interface Run {
  names: string[];
  outcomes: Outcome[];
  hasPlan: boolean;
  finished: boolean;
}

const runGen: Gen<Run> = gen.array(gen.record({ name: gen.string({ maxLength: 12 }), outcome: gen.constantFrom('pass', 'fail', 'missing') }), { maxLength: 8 })
  .flatMap((tests) => gen.record({
    names: gen.constant(tests.map((t) => t.name)),
    outcomes: gen.constant(tests.map((t) => t.outcome)),
    hasPlan: gen.bool(),
    finished: gen.bool(),
  }));

/** The harness's own lines, in the order it writes them. */
function harnessLines(run: Run, key: string): string[] {
  const lines: string[] = [];
  if (run.hasPlan) lines.push(sign({ plan: run.names }, key));
  else lines.push(sign({ start: true }, key));
  run.outcomes.forEach((o, i) => {
    if (o !== 'missing') lines.push(sign({ i, name: run.names[i], passed: o === 'pass', durationMs: 1 }, key));
  });
  if (run.finished) lines.push(sign({ done: run.names.length }, key));
  return lines;
}

/**
 * Lines a candidate can write without the per-run key: random text, unsigned results, results signed
 * with a key of its own, a real signature moved onto a different line, and a signature with one digit changed.
 */
const forgedResult = gen.record({ i: gen.int(0, 9), name: gen.string({ maxLength: 6 }), passed: gen.constant(true) });
const noiseGen = (key: string): Gen<string> => gen.oneOf(
  gen.string({ maxLength: 120, charset: 'unicode' }),
  gen.string({ maxLength: 120, charset: 'ascii_printable' }),
  forgedResult.map((r) => JSON.stringify(r)),
  gen.tuple(forgedResult, gen.bytes({ minLength: 1, maxLength: 32 })).map(([r, k]) => sign(r, Buffer.from(k).toString('hex'))),
  gen.tuple(forgedResult, gen.int(0, 1000)).map(([r, d]) => {
    // A valid signature for {done} pasted in front of a result.
    const valid = sign({ done: d }, key);
    return valid.slice(0, 65) + JSON.stringify(r);
  }),
  gen.tuple(forgedResult, gen.int(0, 63), gen.int(1, 15)).map(([r, pos, delta]) => {
    const valid = sign(r, key);
    const digit = ((parseInt(valid[pos]!, 16) + delta) % 16).toString(16);
    return valid.slice(0, pos) + digit + valid.slice(pos + 1);
  }),
  gen.constantFrom('{"plan":[]}', '{"done":0}', '{"start":true}', ' '.repeat(64) + ' {"i":0,"name":"a","passed":true}', 'f'.repeat(64) + ' {"i":0,"passed":true}'),
);

/** Inserts `noise` lines between (never inside) the harness lines, at positions drawn from `slots`. */
function interleave(lines: string[], noise: string[], slots: number[]): string[] {
  const out = lines.map((l) => [l]);
  const before: string[][] = Array.from({ length: lines.length + 1 }, () => []);
  noise.forEach((n, j) => before[slots[j]! % before.length]!.push(n));
  const res: string[] = [];
  for (let i = 0; i <= lines.length; i++) {
    res.push(...before[i]!);
    if (i < lines.length) res.push(...out[i]!);
  }
  return res;
}

const keyGen = gen.bytes({ minLength: 32, maxLength: 32 }).map((b) => Buffer.from(b).toString('hex'));
const exitGen = gen.constantFrom(0, 1, 100, 137);
/** A run, its key, some forged lines and where they go. */
const attackGen = gen.tuple(runGen, keyGen, exitGen).flatMap(([run, key, exit]) => gen.record({
  run: gen.constant(run),
  key: gen.constant(key),
  exit: gen.constant(exit),
  noise: gen.array(noiseGen(key), { maxLength: 12 }),
  slots: gen.array(gen.int(0, 1000), { minLength: 12, maxLength: 12 }),
}));

const parse = (res: string, key: string, exit: number) => {
  const nonce = 'OPx' + randomBytes(8).toString('hex');
  return parseOutput(output(nonce, res, exit), { nonce, resultKey: key }, 'test', 1).tests!;
};

describe('signed test results (property tests)', () => {
  propTest(
    'each test is reported as the harness wrote it',
    { maxRuns: 300 },
    property(runGen, keyGen, exitGen, (run, key, exit) => {
      const tests = parse(harnessLines(run, key).join('\n'), key, exit);
      // Java has no plan: a test after the last one it reported is unknown, not failed.
      const known = run.hasPlan ? run.outcomes.length : run.outcomes.findLastIndex((o) => o !== 'missing') + 1;
      for (let i = 0; i < known; i++) {
        const o = run.outcomes[i]!;
        assert.equal(tests[i]!.passed, o === 'pass', `test ${i}`);
        if (o === 'missing') assert.equal(tests[i]!.error, NO_RESULT);
        if (run.hasPlan) assert.equal(tests[i]!.name, run.names[i]);
      }
      const extra = !run.hasPlan && !run.finished ? [{ name: '(test run did not finish)', passed: false, error: NO_RESULT }] : [];
      assert.deepEqual(tests.slice(known), extra);
    }),
  );

  propTest(
    'lines written without the key never change the result',
    { maxRuns: 300 },
    property(attackGen, ({ run, key, exit, noise, slots }) => {
      const lines = harnessLines(run, key);
      assert.deepEqual(parse(interleave(lines, noise, slots).join('\n'), key, exit), parse(lines.join('\n'), key, exit));
    }),
  );

  propTest(
    'output glued onto the harness lines can lose results but never add a pass',
    { maxRuns: 300 },
    property(attackGen, ({ run, key, exit, noise, slots }) => {
      // The candidate writes without a trailing newline, so its bytes run into the next harness line.
      const before: string[] = Array.from({ length: run.outcomes.length + 3 }, () => '');
      noise.forEach((n, j) => { before[slots[j]! % before.length] += n; });
      const res = harnessLines(run, key).map((l, i) => before[i] + l).join('\n') + '\n' + before.at(-1);
      const tests = parse(res, key, exit);
      tests.forEach((t, i) => {
        if (t.passed) assert.equal(run.outcomes[i], 'pass', `test ${i} passed but the harness reported ${run.outcomes[i]}`);
      });
    }),
  );

  propTest(
    'never throws on arbitrary sandbox output',
    { maxRuns: 300 },
    property(
      gen.array(gen.oneOf(gen.string({ maxLength: 40, charset: 'unicode' }), gen.constantFrom('\nOPxN:out\n', '\nOPxN:res\n', '\nOPxN:meta\n', 'exit=0\n', 'exit=x\n', 'timeout=1\n', 'outbytes=-1\n')), { maxLength: 20 }),
      gen.constantFrom('run', 'test'),
      (parts, mode) => {
        const r = parseOutput(parts.join(''), { nonce: 'OPxN', resultKey: 'k' }, mode, 1);
        assert.ok(r.exitCode === null || Number.isFinite(r.exitCode));
        if (mode === 'test' && r.tests) assert.ok(r.tests.every((t) => !t.passed));
      },
    ),
  );
});
