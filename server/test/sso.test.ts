// Single sign-on (OIDC) end to end against a mock identity provider that signs real RS256 ID tokens
// and enforces PKCE, plus the infra password login working side by side.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { after, before, describe, it } from 'node:test';
import { exportJWK, generateKeyPair, SignJWT, type JWTPayload } from 'jose';
import { buildApp } from '../src/app.ts';
import { checkClaims, resetOidcDiscovery } from '../src/auth/oidc.ts';
import { config } from '../src/config.ts';
import { openMemoryDb } from '../src/db.ts';
import type { Executor } from '../src/executor.ts';

const CLIENT_ID = 'openpad-test-client';
const CLIENT_SECRET = 'openpad-test-secret';
const APP_ORIGIN = 'https://pad.example.com';

// ------------------------------------------------------------------ mock identity provider
const { privateKey, publicKey } = await generateKeyPair('RS256');
const attacker = await generateKeyPair('RS256');
const jwk = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };

interface Identity { sub: string; email: string; email_verified?: boolean; name?: string; hd?: string }
/** What the next sign-in at the provider returns, and optional tampering. */
let next: { id: Identity; tamper?: 'nonce' | 'signature' | 'audience' | 'issuer' | 'expired' } = { id: { sub: 'x', email: 'x@acme.test' } };
const codes = new Map<string, { nonce: string; challenge: string; redirectUri: string; next: typeof next }>();
let idp: Server;
let ISSUER = '';

function json(res: import('node:http').ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
}

async function idToken(n: typeof next, nonce: string) {
  const claims: JWTPayload = { ...n.id, email_verified: n.id.email_verified ?? true, nonce: n.tamper === 'nonce' ? 'wrong' : nonce };
  return new SignJWT(claims)
    .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
    .setIssuer(n.tamper === 'issuer' ? 'https://evil.test' : ISSUER)
    .setAudience(n.tamper === 'audience' ? 'someone-else' : CLIENT_ID)
    .setIssuedAt()
    .setExpirationTime(n.tamper === 'expired' ? Math.floor(Date.now() / 1000) - 3600 : '5m')
    .sign(n.tamper === 'signature' ? attacker.privateKey : privateKey);
}

function startIdp() {
  idp = createServer(async (req, res) => {
    const url = new URL(req.url!, ISSUER);
    if (url.pathname === '/.well-known/openid-configuration') {
      return json(res, 200, {
        issuer: ISSUER, authorization_endpoint: `${ISSUER}/authorize`, token_endpoint: `${ISSUER}/token`, jwks_uri: `${ISSUER}/jwks`,
        token_endpoint_auth_methods_supported: ['client_secret_basic'],
      });
    }
    if (url.pathname === '/jwks') return json(res, 200, { keys: [jwk] });
    if (url.pathname === '/authorize') {
      const p = url.searchParams;
      assert.equal(p.get('client_id'), CLIENT_ID);
      assert.equal(p.get('response_type'), 'code');
      assert.equal(p.get('code_challenge_method'), 'S256');
      assert.match(p.get('scope')!, /openid/);
      const code = randomBytes(16).toString('hex');
      codes.set(code, { nonce: p.get('nonce')!, challenge: p.get('code_challenge')!, redirectUri: p.get('redirect_uri')!, next });
      const back = new URL(p.get('redirect_uri')!);
      back.searchParams.set('code', code);
      back.searchParams.set('state', p.get('state')!);
      return res.writeHead(302, { location: back.toString() }).end();
    }
    if (url.pathname === '/token' && req.method === 'POST') {
      let body = '';
      for await (const c of req) body += c;
      const form = new URLSearchParams(body);
      const auth = Buffer.from(String(req.headers.authorization).replace(/^Basic /, ''), 'base64').toString();
      if (auth !== `${CLIENT_ID}:${CLIENT_SECRET}`) return json(res, 401, { error: 'invalid_client' });
      const c = codes.get(form.get('code')!);
      codes.delete(form.get('code')!);
      if (!c) return json(res, 400, { error: 'invalid_grant' });
      const challenge = createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url');
      if (challenge !== c.challenge || form.get('redirect_uri') !== c.redirectUri) return json(res, 400, { error: 'invalid_grant' });
      return json(res, 200, { access_token: 'at', token_type: 'Bearer', id_token: await idToken(c.next, c.nonce) });
    }
    res.writeHead(404).end();
  });
  return new Promise<void>((resolve) => idp.listen(0, '127.0.0.1', () => {
    ISSUER = `http://127.0.0.1:${(idp.address() as { port: number }).port}`;
    resolve();
  }));
}

// ------------------------------------------------------------------ app under test
const fakeExecutor: Executor = { execute: async () => { throw new Error('unused'); } };
await startIdp();
Object.assign(config.oidc, { issuer: ISSUER, clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, label: 'Acme', allowedDomains: ['acme.test'], adminEmails: ['boss@acme.test'] });
config.authProviders = ['password', 'oidc'];
config.publicOrigin = APP_ORIGIN;
resetOidcDiscovery();

const db = await openMemoryDb();
const app = await buildApp({ db, executor: fakeExecutor, logger: false });
const H = { 'x-openpad': '1' };
let admin = '';

before(async () => {
  const res = await app.inject({ method: 'POST', url: '/api/auth/login', headers: H, payload: { username: 'admin', password: 'test-password-123' } });
  assert.equal(res.statusCode, 200);
  admin = `op_sid=${res.cookies.find((c) => c.name === 'op_sid')!.value}`;
});
after(async () => {
  await app.close();
  await db.close();
  idp.close();
});

const req = (method: string, url: string, cookie: string, payload?: unknown) =>
  app.inject({ method: method as 'GET', url, headers: { ...H, cookie }, payload: payload as object });

/** Runs the browser side of the flow. Returns where the app finally sends the browser, and the session cookie if any. */
async function sso(id: Identity, opts: { tamper?: (typeof next)['tamper']; returnTo?: string; dropStateCookie?: boolean; replay?: boolean } = {}) {
  next = { id, tamper: opts.tamper };
  const start = await app.inject({ method: 'GET', url: `/api/auth/oidc/start${opts.returnTo ? `?returnTo=${encodeURIComponent(opts.returnTo)}` : ''}` });
  assert.equal(start.statusCode, 302, start.body);
  const stateCookie = start.cookies.find((c) => c.name === 'op_oidc')!;
  assert.equal(stateCookie.httpOnly, true);
  assert.equal(stateCookie.sameSite, 'Lax');
  const atIdp = await fetch(start.headers.location as string, { redirect: 'manual' });
  const callback = new URL(atIdp.headers.get('location')!);
  assert.equal(callback.origin, APP_ORIGIN);
  const cookie = opts.dropStateCookie ? '' : `op_oidc=${stateCookie.value}`;
  const call = () => app.inject({ method: 'GET', url: callback.pathname + callback.search, headers: { cookie } });
  let res = await call();
  if (opts.replay) res = await call();
  const sid = res.cookies.find((c) => c.name === 'op_sid' && c.value);
  return { status: res.statusCode, location: String(res.headers.location), cookie: sid ? `op_sid=${sid.value}` : '' };
}

describe('single sign-on (OIDC)', () => {
  it('login page offers both methods', async () => {
    const r = (await app.inject({ method: 'GET', url: '/api/auth/providers' })).json();
    assert.deepEqual(r.providers.map((p: { id: string }) => p.id), ['password', 'oidc']);
    assert.equal(r.providers[1].label, 'Sign in with Acme');
  });

  it('rejects people nobody invited (no auto-provisioning by default)', async () => {
    const r = await sso({ sub: 's-stranger', email: 'stranger@acme.test' });
    assert.equal(r.location, '/login?sso_error=not_invited');
    assert.equal(r.cookie, '');
  });

  it('admin invites by email; the person signs in as interviewer and lands where they were going', async () => {
    const inv = await req('POST', '/api/users', admin, { kind: 'sso', email: 'Alice@Acme.test', displayName: 'Alice', role: 'interviewer' });
    assert.equal(inv.statusCode, 201, inv.body);
    assert.equal(inv.json().user.invited, true);
    assert.equal(inv.json().user.email, 'alice@acme.test');
    assert.equal((await req('POST', '/api/users', admin, { kind: 'sso', email: 'alice@acme.test', displayName: 'x' })).statusCode, 409);
    assert.equal((await req('POST', '/api/users', admin, { kind: 'sso', email: 'eve@gmail.com', displayName: 'x' })).statusCode, 400);

    const r = await sso({ sub: 's-alice', email: 'alice@acme.test', name: 'Alice Liddell' }, { returnTo: '/admin/problems' });
    assert.equal(r.location, '/admin/problems');
    const me = (await req('GET', '/api/auth/me', r.cookie)).json().user;
    assert.deepEqual([me.role, me.provider, me.email, me.displayName, me.managedByInfra], ['interviewer', 'oidc', 'alice@acme.test', 'Alice Liddell', false]);
    // Interviewers still can't manage users.
    assert.equal((await req('GET', '/api/users', r.cookie)).statusCode, 403);
    const listed = (await req('GET', '/api/users', admin)).json().users.find((u: { email: string }) => u.email === 'alice@acme.test');
    assert.equal(listed.invited, false);
    // Second sign-in matches by subject.
    assert.equal((await sso({ sub: 's-alice', email: 'alice@acme.test' })).location, '/admin');
  });

  it('a different identity claiming an existing email is refused', async () => {
    assert.equal((await sso({ sub: 's-impostor', email: 'alice@acme.test' })).location, '/login?sso_error=conflict');
  });

  it('OIDC_ADMIN_EMAILS sign in as admins managed by the infrastructure', async () => {
    const r = await sso({ sub: 's-boss', email: 'boss@acme.test' });
    const me = (await req('GET', '/api/auth/me', r.cookie)).json().user;
    assert.equal(me.role, 'admin');
    assert.equal(me.managedByInfra, true);
    assert.equal((await req('PATCH', `/api/users/${me.id}`, admin, { role: 'interviewer' })).statusCode, 400);
  });

  it('enforces domain, verified email and every token check', async () => {
    assert.equal((await sso({ sub: 's-e', email: 'eve@evil.test' })).location, '/login?sso_error=domain');
    assert.equal((await sso({ sub: 's-u', email: 'boss@acme.test', email_verified: false })).location, '/login?sso_error=unverified');
    for (const tamper of ['nonce', 'signature', 'audience', 'issuer', 'expired'] as const) {
      const r = await sso({ sub: 's-boss', email: 'boss@acme.test' }, { tamper });
      assert.equal(r.location, '/login?sso_error=provider', tamper);
      assert.equal(r.cookie, '', tamper);
    }
  });

  it('binds the flow to the browser and makes state single-use', async () => {
    assert.equal((await sso({ sub: 's-boss', email: 'boss@acme.test' }, { dropStateCookie: true })).location, '/login?sso_error=expired');
    const replay = await sso({ sub: 's-boss', email: 'boss@acme.test' }, { replay: true });
    assert.equal(replay.location, '/login?sso_error=expired');
  });

  it('never redirects off-site after login', async () => {
    for (const returnTo of ['https://evil.test/admin', '//evil.test/admin', '/admin//evil.test', '/\\evil.test', '/login']) {
      assert.equal((await sso({ sub: 's-boss', email: 'boss@acme.test' }, { returnTo })).location, '/admin', returnTo);
    }
  });

  it('disabled SSO users are refused and SSO accounts have no password', async () => {
    const alice = (await req('GET', '/api/users', admin)).json().users.find((u: { email: string }) => u.email === 'alice@acme.test');
    assert.equal((await req('PATCH', `/api/users/${alice.id}`, admin, { password: 'a-new-password-123' })).statusCode, 400);
    const session = await sso({ sub: 's-alice', email: 'alice@acme.test' });
    assert.equal((await req('POST', '/api/auth/password', session.cookie, { currentPassword: 'x', newPassword: 'a-new-password-123' })).statusCode, 400);
    assert.equal((await req('PATCH', `/api/users/${alice.id}`, admin, { disabled: true })).statusCode, 200);
    assert.equal((await req('GET', '/api/auth/me', session.cookie)).statusCode, 401, 'existing sessions end');
    assert.equal((await sso({ sub: 's-alice', email: 'alice@acme.test' })).location, '/login?sso_error=disabled');
  });

  it('optional auto-provisioning for the allowed domain', async () => {
    config.oidc.autoProvisionRole = 'interviewer';
    try {
      const r = await sso({ sub: 's-new', email: 'newhire@acme.test' });
      assert.equal(r.location, '/admin');
      assert.equal((await req('GET', '/api/auth/me', r.cookie)).json().user.role, 'interviewer');
    } finally {
      config.oidc.autoProvisionRole = undefined;
    }
  });

  it('infra password login keeps working next to SSO', async () => {
    assert.equal((await req('GET', '/api/auth/me', admin)).json().user.provider, 'password');
  });

  it('PASSWORD_LOGIN=infra-admin enforces SSO for staff; the infra admin keeps a break-glass password', async () => {
    const login = (username: string, password: string) =>
      app.inject({ method: 'POST', url: '/api/auth/login', headers: H, payload: { username, password } });
    assert.equal((await req('POST', '/api/users', admin, { username: 'carol', displayName: 'Carol', password: 'carol-password-123' })).statusCode, 201);
    const carolLogin = await login('carol', 'carol-password-123');
    assert.equal(carolLogin.statusCode, 200);
    const carol = `op_sid=${carolLogin.cookies.find((c) => c.name === 'op_sid')!.value}`;
    const carolId = carolLogin.json().user.id;

    config.passwordLogin = 'infra-admin';
    try {
      assert.equal((await app.inject({ method: 'GET', url: '/api/auth/providers' })).json().passwordLogin, 'infra-admin');
      // In-app password accounts: open sessions stop working and new logins are refused like a wrong password.
      assert.equal((await req('GET', '/api/auth/me', carol)).statusCode, 401);
      const refused = await login('carol', 'carol-password-123');
      assert.equal(refused.statusCode, 401);
      assert.equal(refused.json().error, 'Invalid username or password');
      // Admins can't create password accounts or set passwords any more; SSO invites still work.
      assert.equal((await req('POST', '/api/users', admin, { username: 'dave', displayName: 'Dave', password: 'dave-password-1234' })).statusCode, 400);
      assert.equal((await req('PATCH', `/api/users/${carolId}`, admin, { password: 'another-password-1' })).statusCode, 400);
      assert.equal((await req('POST', '/api/users', admin, { kind: 'sso', email: 'dave@acme.test', displayName: 'Dave' })).statusCode, 201);
      // Break-glass: the infra admin's password login and session keep working, and SSO works.
      assert.equal((await login('admin', 'test-password-123')).statusCode, 200);
      assert.equal((await req('GET', '/api/auth/me', admin)).statusCode, 200);
      const dave = await sso({ sub: 's-dave', email: 'dave@acme.test' });
      assert.equal((await req('GET', '/api/auth/me', dave.cookie)).json().user.provider, 'oidc');
    } finally {
      config.passwordLogin = 'everyone';
    }
    // Turning enforcement off restores password accounts.
    assert.equal((await req('GET', '/api/auth/me', carol)).statusCode, 200);
  });

  it('Google: requires the Workspace hd claim, so personal accounts are refused', () => {
    const issuer = config.oidc.issuer;
    config.oidc.issuer = 'https://accounts.google.com';
    try {
      const base = { sub: '1', email: 'carol@acme.test', email_verified: true, nonce: 'n' };
      assert.equal(checkClaims(base, 'n'), 'domain');
      assert.equal(checkClaims({ ...base, hd: 'other.test' }, 'n'), 'domain');
      assert.deepEqual(checkClaims({ ...base, hd: 'acme.test' }, 'n'), { sub: '1', email: 'carol@acme.test', name: 'carol@acme.test' });
    } finally {
      config.oidc.issuer = issuer;
    }
  });
});
