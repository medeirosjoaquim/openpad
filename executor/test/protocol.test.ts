process.env.EXECUTOR_TOKEN ??= 'test-token-test-token-test-token';

import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { it } from 'node:test';
import { NO_RESULT, parseOutput } from '../src/protocol.ts';
import { createTar } from '../src/tar.ts';

const key = 'k'.repeat(64);
const sign = (o: unknown, k = key) => {
  const json = JSON.stringify(o);
  return `${createHmac('sha256', k).update(json).digest('hex')} ${json}`;
};
const output = (n: string, res: string[], exit = 0) =>
  `\n${n}:out\nhello\n\n${n}:err\n\n${n}:res\n${res.join('\n')}\n\n${n}:meta\nexit=${exit}\ntimeout=0\noutbytes=7\nerrbytes=0\n`;

it('parses sections and signed results', () => {
  const n = 'OPxabc';
  const raw = output(n, [sign({ plan: ['a'] }), sign({ i: 0, name: 'a', passed: true }), 'not json', sign({ done: 1 })]);
  const r = parseOutput(raw, { nonce: n, resultKey: key }, 'test', 5);
  assert.equal(r.stdout, 'hello\n');
  assert.equal(r.status, 'ok');
  assert.deepEqual(r.tests, [{ name: 'a', passed: true, error: undefined, durationMs: undefined }]);
});

it('ignores unsigned, wrongly signed and duplicate results, and fails tests that never reported', () => {
  const n = 'OPxabc';
  const raw = output(n, [
    sign({ plan: ['a', 'b', 'c'] }),
    sign({ i: 0, name: 'a', passed: false, error: 'nope' }),
    sign({ i: 0, name: 'a', passed: true }), // duplicate: the first one counts
    '{"i":1,"name":"b","passed":true}', // unsigned
    sign({ i: 1, name: 'b', passed: true }, 'x'.repeat(64)), // signed with another key
    sign({ i: 7, name: 'zzz', passed: true }), // not in the plan
  ]);
  const r = parseOutput(raw, { nonce: n, resultKey: key }, 'test', 5);
  assert.deepEqual(r.tests!.map((t) => [t.name, t.passed, t.error]), [['a', false, 'nope'], ['b', false, NO_RESULT], ['c', false, NO_RESULT]]);
});

it('marks a run without a plan that never finished as failed', () => {
  const n = 'OPxabc';
  const raw = output(n, [sign({ i: 0, name: 'a', passed: true })]);
  const r = parseOutput(raw, { nonce: n, resultKey: key }, 'test', 5);
  assert.deepEqual(r.tests!.map((t) => t.passed), [true, false]);
  const finished = parseOutput(output(n, [sign({ i: 0, name: 'a', passed: true }), sign({ done: 1 })]), { nonce: n, resultKey: key }, 'test', 5);
  assert.deepEqual(finished.tests!.map((t) => t.passed), [true]);
});

it('fails a clean exit that left no signed result at all', () => {
  const n = 'OPxabc';
  const r = parseOutput(output(n, ['{"i":0,"name":"a","passed":true}']), { nonce: n, resultKey: key }, 'test', 5);
  assert.deepEqual(r.tests!.map((t) => t.passed), [false]);
  const crashed = parseOutput(output(n, [], 1), { nonce: n, resultKey: key }, 'test', 5);
  assert.deepEqual(crashed.tests, []);
});

it('reports internal error without meta', () => {
  assert.equal(parseOutput('garbage', { nonce: 'OPx1', resultKey: key }, 'run', 1).status, 'internal_error');
});

it('builds tar with 512-byte blocks and rejects traversal', () => {
  const t = createTar({ 'a/b.txt': 'hi' });
  assert.equal(t.length % 512, 0);
  assert.throws(() => createTar({ '../x': '' }));
  assert.throws(() => createTar({ '/etc/passwd': '' }));
});
