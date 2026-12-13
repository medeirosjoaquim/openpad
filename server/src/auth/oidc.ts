import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { createRemoteJWKSet, jwtVerify, type JWTPayload } from 'jose';
import { config, isGoogle } from '../config.ts';
import { now, type DB } from '../db.ts';
import { safeEqual } from './password.ts';
import { createSession, type StaffRole, type User } from './sessions.ts';

/**
 * Single sign-on with OpenID Connect (Google Workspace by default).
 *
 *   GET /api/auth/oidc/start     -> redirect to the identity provider
 *   GET /api/auth/oidc/callback  -> verify, map to a user, start a normal session
 *
 * Authorization-code flow with PKCE (S256), a single-use `state` bound to this browser by a cookie,
 * and a `nonce` checked in the ID token. The ID token signature is verified against the provider's
 * JWKS, plus issuer, audience, expiry, verified email and an allow-list of domains (for Google, the
 * Workspace `hd` claim, so personal Gmail accounts can never sign in).
 */

const STATE_COOKIE = 'op_oidc';
const COOKIE_PATH = '/api/auth/oidc';
const FLOW_TTL_MS = 10 * 60_000;

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
const b64url = (b: Buffer) => b.toString('base64url');

interface Metadata {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
  token_endpoint_auth_methods_supported?: string[];
}

let discovery: Promise<{ meta: Metadata; jwks: ReturnType<typeof createRemoteJWKSet> }> | undefined;

/** Fetches (and caches) the provider's discovery document and key set. */
function provider() {
  discovery ??= (async () => {
    const res = await fetch(`${config.oidc.issuer}/.well-known/openid-configuration`, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`OIDC discovery failed: HTTP ${res.status}`);
    const meta = (await res.json()) as Metadata;
    if (meta.issuer.replace(/\/$/, '') !== config.oidc.issuer) throw new Error(`OIDC discovery issuer mismatch: ${meta.issuer}`);
    for (const k of ['authorization_endpoint', 'token_endpoint', 'jwks_uri'] as const) {
      if (typeof meta[k] !== 'string' || !/^https?:\/\//.test(meta[k])) throw new Error(`OIDC discovery: bad ${k}`);
    }
    return { meta, jwks: createRemoteJWKSet(new URL(meta.jwks_uri)) };
  })().catch((e) => {
    discovery = undefined; // retry on the next login
    throw e;
  });
  return discovery;
}

/** Test hook: forget the cached discovery document. */
export function resetOidcDiscovery() {
  discovery = undefined;
}

const redirectUri = () => `${config.publicOrigin}/api/auth/oidc/callback`;

/** Only same-site admin paths are allowed as post-login destinations (no open redirects). */
function safeReturnTo(v: unknown) {
  return typeof v === 'string' && /^\/admin(\/[\w\-./?=&%]*)?$/.test(v) && !v.includes('//') && v.length < 300 ? v : '/admin';
}

/** Error codes the login page knows how to explain. */
export type SsoError = 'cancelled' | 'expired' | 'provider' | 'domain' | 'unverified' | 'not_invited' | 'disabled' | 'conflict';

export interface SsoClaims {
  sub: string;
  email: string;
  name: string;
}

interface Row extends User {
  disabled: number;
  subject: string;
}
const COLS = 'id, username, display_name, email, provider, role, disabled, subject';

/** Admin emails listed in OIDC_ADMIN_EMAILS are managed by the infrastructure, like the bootstrap admin. */
export const isSsoInfraAdmin = (u: { provider: string; email: string | null }) =>
  u.provider === 'oidc' && Boolean(u.email) && config.oidc.adminEmails.includes(u.email!.toLowerCase());

/**
 * Maps a verified identity to a staff account:
 *   1. an account already linked to this subject;
 *   2. an account an admin added for this email ("invited"), which gets linked now;
 *   3. otherwise a new account, only for OIDC_ADMIN_EMAILS or when OIDC_AUTO_PROVISION_ROLE is set.
 */
export async function resolveSsoUser(db: DB, claims: SsoClaims): Promise<User | SsoError> {
  const email = claims.email.toLowerCase();
  const infraAdmin = config.oidc.adminEmails.includes(email);
  const t = now();

  let row = await db.get<Row>(`SELECT ${COLS} FROM users WHERE provider = 'oidc' AND subject = ?`, claims.sub);
  if (!row) {
    const byEmail = await db.get<Row>(`SELECT ${COLS} FROM users WHERE provider = 'oidc' AND email = ?`, email);
    if (byEmail && !byEmail.subject.startsWith('pending:')) return 'conflict'; // same email, different identity
    if (byEmail) {
      await db.run('UPDATE users SET subject = ? WHERE id = ?', claims.sub, byEmail.id);
      row = { ...byEmail, subject: claims.sub };
    }
  }
  if (!row) {
    const role: StaffRole | undefined = infraAdmin ? 'admin' : config.oidc.autoProvisionRole;
    if (!role) return 'not_invited';
    const id = randomUUID();
    await db.run(
      "INSERT INTO users (id, username, display_name, email, provider, subject, role, created_at) VALUES (?, ?, ?, ?, 'oidc', ?, ?, ?)",
      id, email, claims.name, email, claims.sub, role, t,
    );
    row = { id, username: email, display_name: claims.name, email, provider: 'oidc', role, disabled: 0, subject: claims.sub };
  }
  if (row.disabled) return 'disabled';

  const role: StaffRole = infraAdmin ? 'admin' : row.role;
  await db.run('UPDATE users SET display_name = ?, role = ?, last_login_at = ? WHERE id = ?', claims.name, role, t, row.id);
  if (row.email !== email) {
    // The address changed at the provider (the subject is the stable identifier). Keep the old one on a clash.
    await db.run('UPDATE users SET email = ?, username = ? WHERE id = ?', email, email, row.id).catch(() => {});
  }
  return { id: row.id, username: email, display_name: claims.name, email, provider: 'oidc', role };
}

/** Validates the ID token claims beyond what jwtVerify checks. Exported for tests. */
export function checkClaims(payload: JWTPayload, nonce: string): SsoClaims | SsoError {
  if (typeof payload.nonce !== 'string' || !safeEqual(payload.nonce, nonce)) return 'provider';
  if (Array.isArray(payload.aud) && payload.aud.length > 1 && payload.azp !== config.oidc.clientId) return 'provider';
  const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
  if (!email || !/^[^@\s]+@[^@\s]+$/.test(email) || typeof payload.sub !== 'string' || !payload.sub) return 'provider';
  if (payload.email_verified !== true && payload.email_verified !== 'true') return 'unverified';
  const domain = email.split('@')[1]!;
  if (!config.oidc.allowedDomains.includes(domain)) return 'domain';
  // Google: `hd` is only present for Google Workspace accounts and names the organisation's domain.
  if (isGoogle(config.oidc.issuer) && !(typeof payload.hd === 'string' && config.oidc.allowedDomains.includes(payload.hd.toLowerCase()))) {
    return 'domain';
  }
  const name = typeof payload.name === 'string' && payload.name.trim() ? payload.name.trim().slice(0, 100) : email;
  return { sub: payload.sub, email, name };
}

export async function oidcRoutes(app: FastifyInstance, { db }: { db: DB }) {
  const enabled = () => config.authProviders.includes('oidc');
  const cookieOpts = { httpOnly: true, secure: config.cookieSecure, sameSite: 'lax' as const, path: COOKIE_PATH };

  const fail = (reply: FastifyReply, code: SsoError) => {
    reply.clearCookie(STATE_COOKIE, { path: COOKIE_PATH });
    return reply.redirect(`/login?sso_error=${code}`);
  };

  app.get<{ Querystring: { returnTo?: string } }>(
    '/api/auth/oidc/start',
    { config: { rateLimit: { max: 30, timeWindow: '5 minutes' } } },
    async (req, reply) => {
      if (!enabled()) return reply.code(404).send({ error: 'single sign-on is not enabled' });
      let meta: Metadata;
      try {
        meta = (await provider()).meta;
      } catch (e) {
        req.log.error({ err: e }, 'OIDC discovery failed');
        return fail(reply, 'provider');
      }
      const state = b64url(randomBytes(32));
      const nonce = b64url(randomBytes(32));
      const verifier = b64url(randomBytes(48));
      const t = now();
      await db.run('DELETE FROM oidc_logins WHERE expires_at < ?', t);
      await db.run(
        'INSERT INTO oidc_logins (state_hash, code_verifier, nonce, return_to, expires_at) VALUES (?, ?, ?, ?, ?)',
        sha256(state), verifier, nonce, safeReturnTo(req.query.returnTo), t + FLOW_TTL_MS,
      );
      // SameSite=Lax: the provider sends the browser back with a top-level GET, which Lax allows.
      reply.setCookie(STATE_COOKIE, state, { ...cookieOpts, maxAge: FLOW_TTL_MS / 1000 });

      const url = new URL(meta.authorization_endpoint);
      url.search = new URLSearchParams({
        response_type: 'code',
        client_id: config.oidc.clientId,
        redirect_uri: redirectUri(),
        scope: 'openid email profile',
        state,
        nonce,
        code_challenge: b64url(createHash('sha256').update(verifier).digest()),
        code_challenge_method: 'S256',
        prompt: 'select_account',
        // Google: pre-select the Workspace domain on the account chooser (a hint; enforced on return).
        ...(isGoogle(config.oidc.issuer) && config.oidc.allowedDomains.length === 1 ? { hd: config.oidc.allowedDomains[0]! } : {}),
      }).toString();
      return reply.redirect(url.toString());
    },
  );

  app.get<{ Querystring: { code?: string; state?: string; error?: string } }>(
    '/api/auth/oidc/callback',
    { config: { rateLimit: { max: 30, timeWindow: '5 minutes' } } },
    async (req, reply) => {
      if (!enabled()) return reply.code(404).send({ error: 'single sign-on is not enabled' });
      const { code, state, error } = req.query;
      if (error) return fail(reply, error === 'access_denied' ? 'cancelled' : 'provider');

      // The state must match the one this browser started with (login CSRF), and is single-use.
      const cookieState = req.cookies[STATE_COOKIE];
      if (typeof state !== 'string' || typeof code !== 'string' || !cookieState || !safeEqual(cookieState, state)) {
        return fail(reply, 'expired');
      }
      const flow = await db.get<{ code_verifier: string; nonce: string; return_to: string; expires_at: number }>(
        'SELECT code_verifier, nonce, return_to, expires_at FROM oidc_logins WHERE state_hash = ?', sha256(state),
      );
      const consumed = (await db.run('DELETE FROM oidc_logins WHERE state_hash = ?', sha256(state))).changes === 1;
      if (!flow || !consumed || flow.expires_at < now()) return fail(reply, 'expired');

      let claims: SsoClaims | SsoError;
      try {
        const { meta, jwks } = await provider();
        const form = new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: redirectUri(), code_verifier: flow.code_verifier });
        const headers: Record<string, string> = { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' };
        const methods = meta.token_endpoint_auth_methods_supported ?? ['client_secret_basic'];
        if (methods.includes('client_secret_basic')) {
          const enc = (s: string) => encodeURIComponent(s);
          headers.authorization = `Basic ${Buffer.from(`${enc(config.oidc.clientId)}:${enc(config.oidc.clientSecret)}`).toString('base64')}`;
        } else {
          form.set('client_id', config.oidc.clientId);
          form.set('client_secret', config.oidc.clientSecret);
        }
        const res = await fetch(meta.token_endpoint, { method: 'POST', headers, body: form, signal: AbortSignal.timeout(10_000) });
        const body = (await res.json().catch(() => ({}))) as { id_token?: string; error?: string };
        if (!res.ok || typeof body.id_token !== 'string') throw new Error(`token endpoint: HTTP ${res.status} ${body.error ?? ''}`);
        const { payload } = await jwtVerify(body.id_token, jwks, {
          // Google documents both forms of its issuer.
          issuer: isGoogle(config.oidc.issuer) ? ['https://accounts.google.com', 'accounts.google.com'] : config.oidc.issuer,
          audience: config.oidc.clientId,
          clockTolerance: 60,
        });
        claims = checkClaims(payload, flow.nonce);
      } catch (e) {
        req.log.warn({ err: e }, 'OIDC callback failed');
        return fail(reply, 'provider');
      }
      if (typeof claims === 'string') {
        req.log.warn({ reason: claims, ip: req.ip }, 'SSO login rejected');
        return fail(reply, claims);
      }
      const user = await resolveSsoUser(db, claims);
      if (typeof user === 'string') {
        req.log.warn({ reason: user, email: claims.email, ip: req.ip }, 'SSO login rejected');
        return fail(reply, user);
      }
      reply.clearCookie(STATE_COOKIE, { path: COOKIE_PATH });
      await createSession(db, user, req, reply);
      req.log.info({ user: user.username, role: user.role, ip: req.ip, provider: 'oidc' }, 'login');
      return reply.redirect(flow.return_to);
    },
  );
}
