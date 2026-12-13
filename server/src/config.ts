import { isValidTotpSecret } from './auth/totp.ts';

const env = process.env;

function required(name: string): string {
  const v = env[name];
  if (!v) throw new Error(`Missing required environment variable ${name}`);
  return v;
}

const production = env.NODE_ENV === 'production';

const list = (v: string | undefined) => (v ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
export const isGoogle = (issuer: string) => /^https:\/\/accounts\.google\.com\/?$/.test(issuer);

function parseTrustProxy(v: string | undefined): boolean | number | string {
  if (!v || v === 'false') return false;
  if (v === 'true') return true;
  if (/^\d+$/.test(v)) return Number(v);
  return v;
}

export const config = {
  production,
  port: Number(env.PORT ?? 8080),
  host: env.HOST ?? '0.0.0.0',
  /** Public origin, e.g. https://pad.example.com. Used for candidate links and Origin checks. */
  publicOrigin: env.PUBLIC_ORIGIN?.replace(/\/$/, '') || undefined,
  /** PostgreSQL connection string (e.g. Cloud SQL). When unset, SQLite in DATA_DIR is used. */
  databaseUrl: env.DATABASE_URL || undefined,
  dataDir: env.DATA_DIR ?? './data',
  webDist: env.WEB_DIST ?? new URL('../../web/dist', import.meta.url).pathname,
  /** "true", "false", a hop count ("1") or a comma-separated list of trusted proxy IPs/CIDRs. */
  trustProxy: parseTrustProxy(env.TRUST_PROXY),
  cookieSecure: env.COOKIE_SECURE ? env.COOKIE_SECURE === 'true' : production,
  sessionTtlHours: Number(env.SESSION_TTL_HOURS ?? 12),
  /** Hours a candidate link keeps working (read-only) after the interview ends. 0 = stops at once. */
  candidateLinkGraceHours: Number(env.CANDIDATE_LINK_GRACE_HOURS ?? 24),

  executorUrl: env.EXECUTOR_URL ?? 'http://127.0.0.1:7070',
  executorToken: required('EXECUTOR_TOKEN'),

  /** Local admin credentials, provisioned through the infrastructure (env / secrets). */
  admin: {
    username: env.ADMIN_USERNAME ?? 'admin',
    passwordHash: env.ADMIN_PASSWORD_HASH || undefined,
    /** Plain-text password: only allowed outside production, for local development. */
    password: env.ADMIN_PASSWORD || undefined,
    /**
     * Base32 TOTP secret (npm run totp-secret). When set, the infra admin's password login also needs
     * a 6-digit code from an authenticator app.
     */
    totpSecret: env.ADMIN_TOTP_SECRET?.replace(/\s/g, '').toUpperCase() || undefined,
  },
  /** Comma-separated list of enabled login methods: "password" and/or "oidc" (single sign-on). */
  authProviders: (env.AUTH_PROVIDERS ?? 'password').split(',').map((s) => s.trim()).filter(Boolean),
  /**
   * Who may sign in with a password: "everyone" (default) or "infra-admin" (enforce SSO for staff;
   * only ADMIN_USERNAME keeps a break-glass password, in-app passwords stop working).
   */
  passwordLogin: (env.PASSWORD_LOGIN || 'everyone') as 'everyone' | 'infra-admin',
  /**
   * Single sign-on via OpenID Connect. Defaults to Google Workspace; any OIDC provider works
   * (Okta, Entra ID, Keycloak...) by changing OIDC_ISSUER.
   */
  oidc: {
    issuer: (env.OIDC_ISSUER ?? 'https://accounts.google.com').replace(/\/$/, ''),
    clientId: env.OIDC_CLIENT_ID ?? '',
    clientSecret: env.OIDC_CLIENT_SECRET ?? '',
    /** Button label on the login page. */
    label: env.OIDC_LABEL || (env.OIDC_ISSUER && !isGoogle(env.OIDC_ISSUER) ? 'SSO' : 'Google'),
    /** Only identities in these email domains (Google: Workspace "hd" claim) may sign in. Required. */
    allowedDomains: list(env.OIDC_ALLOWED_DOMAINS),
    /** These people always get the admin role (managed here, like ADMIN_USERNAME). */
    adminEmails: list(env.OIDC_ADMIN_EMAILS),
    /**
     * Role given to people from an allowed domain on their first sign-in. Empty (default): nobody is
     * created automatically; an admin adds them under Users first ("invite by email").
     */
    autoProvisionRole: (env.OIDC_AUTO_PROVISION_ROLE || undefined) as 'interviewer' | 'admin' | undefined,
  },
  seedSamples: env.SEED_SAMPLE_PROBLEMS !== 'false',
};

if (production && !config.publicOrigin) {
  // Candidate links and the Origin (CSRF / WebSocket) checks would otherwise trust the request's Host header.
  throw new Error('PUBLIC_ORIGIN is required in production (e.g. https://pad.example.com).');
}
if (!Number.isFinite(config.candidateLinkGraceHours) || config.candidateLinkGraceHours < 0) {
  throw new Error('CANDIDATE_LINK_GRACE_HOURS must be a number of hours (0 or more).');
}
if (config.admin.password && !config.admin.passwordHash && production) {
  throw new Error('ADMIN_PASSWORD (plain text) is not allowed in production. Set ADMIN_PASSWORD_HASH (npm run hash-password).');
}
if (config.authProviders.includes('password') && !config.admin.password && !config.admin.passwordHash) {
  throw new Error('Password login enabled but neither ADMIN_PASSWORD_HASH nor ADMIN_PASSWORD is set.');
}
if (config.authProviders.includes('oidc')) {
  const o = config.oidc;
  const missing = [['OIDC_CLIENT_ID', o.clientId], ['OIDC_CLIENT_SECRET', o.clientSecret], ['PUBLIC_ORIGIN', config.publicOrigin]]
    .filter(([, v]) => !v).map(([k]) => k);
  if (missing.length) throw new Error(`AUTH_PROVIDERS includes oidc but ${missing.join(', ')} ${missing.length > 1 ? 'are' : 'is'} not set.`);
  if (!o.allowedDomains.length) throw new Error('AUTH_PROVIDERS includes oidc: set OIDC_ALLOWED_DOMAINS (e.g. example.com) so only your organisation can sign in.');
  if (o.autoProvisionRole && !['interviewer', 'admin'].includes(o.autoProvisionRole)) {
    throw new Error('OIDC_AUTO_PROVISION_ROLE must be empty, "interviewer" or "admin".');
  }
  const u = new URL(o.issuer);
  if (u.protocol !== 'https:' && !(production === false && ['localhost', '127.0.0.1'].includes(u.hostname))) {
    throw new Error('OIDC_ISSUER must use https.');
  }
}
if (config.admin.totpSecret && !isValidTotpSecret(config.admin.totpSecret)) {
  throw new Error('ADMIN_TOTP_SECRET must be base32 and at least 128 bits. Generate one with: npm run totp-secret');
}
if (!['everyone', 'infra-admin'].includes(config.passwordLogin)) throw new Error('PASSWORD_LOGIN must be "everyone" or "infra-admin".');
if (config.passwordLogin === 'infra-admin' && !config.authProviders.includes('oidc')) {
  throw new Error('PASSWORD_LOGIN=infra-admin enforces single sign-on: add "oidc" to AUTH_PROVIDERS.');
}
/** True when in-app (non-infra) password accounts are switched off in favour of SSO. */
export const ssoEnforced = () => config.passwordLogin === 'infra-admin';
