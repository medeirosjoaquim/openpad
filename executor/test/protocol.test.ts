process.env.EXECUTOR_TOKEN ??= 'test-token-test-token-test-token';

import assert from 'node:assert/strict';
import { it } from 'node:test';
import { parseOutput } from '../src/protocol.ts';
import { createTar } from '../src/tar.ts';

it('parses sections', () => {
  const n = 'OPxabc';
  const raw = `\n${n}:out\nhello\n\n${n}:err\n\n${n}:res\n{"name":"a","passed":true}\nnot json\n\n${n}:meta\nexit=0\ntimeout=0\noutbytes=7\nerrbytes=0\n`;
  const r = parseOutput(raw, n, 'test', 5);
  assert.equal(r.stdout, 'hello\n');
  assert.equal(r.status, 'ok');
  assert.deepEqual(r.tests, [{ name: 'a', passed: true, error: undefined, durationMs: undefined }]);
});

it('reports internal error without meta', () => {
  assert.equal(parseOutput('garbage', 'OPx1', 'run', 1).status, 'internal_error');
});

it('builds tar with 512-byte blocks and rejects traversal', () => {
  const t = createTar({ 'a/b.txt': 'hi' });
  assert.equal(t.length % 512, 0);
  assert.throws(() => createTar({ '../x': '' }));
  assert.throws(() => createTar({ '/etc/passwd': '' }));
});
