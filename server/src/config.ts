const env = process.env;

function required(name: string): string {
  const v = env[name];
  if (!v) throw new Error(`Missing required environment variable ${name}`);
  return v;
}

const production = env.NODE_ENV === 'production';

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

  executorUrl: env.EXECUTOR_URL ?? 'http://127.0.0.1:7070',
  executorToken: required('EXECUTOR_TOKEN'),

  /** Local admin credentials, provisioned through the infrastructure (env / secrets). */
  admin: {
    username: env.ADMIN_USERNAME ?? 'admin',
    passwordHash: env.ADMIN_PASSWORD_HASH || undefined,
    /** Plain-text password: only allowed outside production, for local development. */
    password: env.ADMIN_PASSWORD || undefined,
  },
  /** Comma-separated list of enabled login providers. "password" today; "oidc" reserved for SSO. */
  authProviders: (env.AUTH_PROVIDERS ?? 'password').split(',').map((s) => s.trim()).filter(Boolean),
  seedSamples: env.SEED_SAMPLE_PROBLEMS !== 'false',
};

if (config.admin.password && !config.admin.passwordHash && production) {
  throw new Error('ADMIN_PASSWORD (plain text) is not allowed in production. Set ADMIN_PASSWORD_HASH (npm run hash-password).');
}
if (config.authProviders.includes('password') && !config.admin.password && !config.admin.passwordHash) {
  throw new Error('Password login enabled but neither ADMIN_PASSWORD_HASH nor ADMIN_PASSWORD is set.');
}
