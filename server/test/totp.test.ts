// TOTP for the infrastructure (break-glass) admin: RFC 6238 vectors and the login flow.
import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import { buildApp } from '../src/app.ts';
import { base32Decode, base32Encode, currentStep, isValidTotpSecret, totpAt, verifyTotp } from '../src/auth/totp.ts';
import { config } from '../src/config.ts';
import { openMemoryDb } from '../src/db.ts';
import type { Executor } from '../src/executor.ts';

describe('TOTP (RFC 6238)', () => {
  const key = Buffer.from('12345678901234567890'); // RFC 6238 appendix B, SHA-1
  for (const [t, code] of [[59, '94287082'], [1111111109, '07081804'], [1111111111, '14050471'], [1234567890, '89005924'], [2000000000, '69279037'], [20000000000, '65353130']] as const) {
    it(`T=${t} -> ${code}`, () => assert.equal(totpAt(key, Math.floor(t / 30), 8), code));
  }

  it('base32 round-trips and validates secret strength', () => {
    assert.deepEqual(base32Decode(base32Encode(key)), key);
    assert.equal(base32Encode(Buffer.from('foobar')), 'MZXW6YTBOI'); // RFC 4648 vector (unpadded)
    assert.equal(isValidTotpSecret(base32Encode(Buffer.alloc(20, 7))), true);
    assert.equal(isValidTotpSecret('JBSWY3DP'), false, 'too short');
    assert.equal(isValidTotpSecret('not base32!'), false);
  });

  it('accepts ±1 step of clock drift, nothing further', () => {
    const secret = base32Encode(key);
    const now = 1_800_000_000_000;
    const step = currentStep(now);
    for (const d of [-1, 0, 1]) assert.equal(verifyTotp(secret, totpAt(key, step + d), now), step + d);
    for (const d of [-3, -2, 2, 3]) assert.equal(verifyTotp(secret, totpAt(key, step + d), now), null);
    assert.equal(verifyTotp(secret, '12345', now), null);
    assert.equal(verifyTotp(secret, 'abcdef', now), null);
  });
});

describe('infra admin login with TOTP', async () => {
  const secret = base32Encode(Buffer.from('openpad-test-secret-0123'));
  const code = (offset = 0) => totpAt(base32Decode(secret), currentStep() + offset);
  config.admin.totpSecret = secret;
  const db = await openMemoryDb();
  const fakeExecutor: Executor = { execute: async () => { throw new Error('unused'); } };
  const app = await buildApp({ db, executor: fakeExecutor, logger: false });
  after(async () => {
    await app.close();
    await db.close();
  });
  let adminCookie = '';
  const login = (body: object) =>
    app.inject({ method: 'POST', url: '/api/auth/login', headers: { 'x-openpad': '1' }, payload: { username: 'admin', ...body } });

  it('wrong password: plain failure, no hint that a code exists', async () => {
    const r = await login({ password: 'nope' });
    assert.equal(r.statusCode, 401);
    assert.equal(r.json().totpRequired, undefined);
    assert.equal((await login({ password: 'nope', totp: code() })).json().totpRequired, undefined);
  });

  it('right password without a code asks for one and creates no session', async () => {
    const r = await login({ password: 'test-password-123' });
    assert.equal(r.statusCode, 401);
    assert.equal(r.json().totpRequired, true);
    assert.equal(r.cookies.find((c) => c.name === 'op_sid'), undefined);
  });

  it('wrong code is refused', async () => {
    const wrong = code() === '000000' ? '111111' : '000000';
    const r = await login({ password: 'test-password-123', totp: wrong });
    assert.equal(r.statusCode, 401);
    assert.equal(r.json().error, 'Invalid authenticator code.');
  });

  it('right password + code signs in; the same code cannot be used again', async () => {
    const c = code();
    const ok = await login({ password: 'test-password-123', totp: c });
    assert.equal(ok.statusCode, 200, ok.body);
    assert.equal(ok.json().user.role, 'admin');
    adminCookie = `op_sid=${ok.cookies.find((x) => x.name === 'op_sid')!.value}`;
    assert.equal((await login({ password: 'test-password-123', totp: c })).statusCode, 401, 'replay');
    // An older code (previous step) is also refused once a newer one was used.
    assert.equal((await login({ password: 'test-password-123', totp: code(-1) })).statusCode, 401);
  });

  it('the next code works (drift window, single use per step)', async () => {
    const r = await login({ password: 'test-password-123', totp: code(1) });
    assert.equal(r.statusCode, 200, r.body);
  });

  it('in-app password users are not affected by the infra admin TOTP', async () => {
    const H = { 'x-openpad': '1', cookie: adminCookie };
    const created = await app.inject({ method: 'POST', url: '/api/users', headers: H, payload: { username: 'erin', displayName: 'Erin', password: 'erin-password-123' } });
    assert.equal(created.statusCode, 201, created.body);
    const r = await app.inject({ method: 'POST', url: '/api/auth/login', headers: { 'x-openpad': '1' }, payload: { username: 'erin', password: 'erin-password-123' } });
    assert.equal(r.statusCode, 200, r.body);
  });
});
