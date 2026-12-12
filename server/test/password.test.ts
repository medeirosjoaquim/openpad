import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { it } from 'node:test';
import { hashPassword, verifyPassword } from '../src/auth/password.ts';

it('hashes and verifies', async () => {
  const h = await hashPassword('correct horse battery');
  assert.match(h, /^scrypt:32768:8:1:/);
  assert.equal(h.includes('$'), false);
  assert.equal(await verifyPassword('correct horse battery', h), true);
  assert.equal(await verifyPassword('wrong', h), false);
  assert.equal(await verifyPassword('x', 'garbage'), false);
  assert.equal(await verifyPassword('x', 'scrypt:99999999:8:1:AA==:AA=='), false);
});

it('accepts hashes from the CLI script and legacy $ separators', async () => {
  const script = new URL('../../scripts/hash-password.mjs', import.meta.url).pathname;
  const out = execFileSync('node', [script], { input: 'cli-password-123' }).toString().trim();
  assert.equal(await verifyPassword('cli-password-123', out), true);
  assert.equal(await verifyPassword('cli-password-123', out.replaceAll(':', '$')), true);
});
