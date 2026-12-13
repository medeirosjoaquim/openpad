import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import websocket from '@fastify/websocket';
import Fastify, { type FastifyRequest } from 'fastify';
import { existsSync } from 'node:fs';
import { activity } from './activity.ts';
import { oidcRoutes } from './auth/oidc.ts';
import { authRoutes } from './auth/routes.ts';
import { config } from './config.ts';
import type { DB } from './db.ts';
import type { Executor } from './executor.ts';
import { padRoutes } from './routes/pads.ts';
import { problemRoutes } from './routes/problems.ts';
import { userRoutes } from './routes/users.ts';

export async function buildApp({ db, executor, logger = true }: { db: DB; executor: Executor; logger?: boolean }) {
  const app = Fastify({
    logger: logger
      ? {
          level: process.env.LOG_LEVEL ?? 'info',
          serializers: {
            // Candidate links are bearer secrets: keep them out of logs.
            req: (req: { method: string; url: string; ip?: string }) => ({
              method: req.method,
              url: req.url.replace(/(\/pad\/|\/api\/c\/|[?&]token=)[A-Za-z0-9_-]+/g, '$1[redacted]'),
              remoteAddress: req.ip,
            }),
          },
        }
      : false,
    trustProxy: config.trustProxy as boolean | string, // numbers (hop count) are supported at runtime
    bodyLimit: 1024 * 1024,
  });

  const publicOrigin = (req: FastifyRequest) => config.publicOrigin ?? `${req.protocol}://${req.host}`;
  const isAllowedOrigin = (req: FastifyRequest) => {
    const origin = req.headers.origin;
    if (!origin) return false;
    return origin === publicOrigin(req);
  };

  await app.register(cookie);
  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"], // Monaco injects inline styles
        imgSrc: ["'self'", 'data:'],
        fontSrc: ["'self'", 'data:'],
        workerSrc: ["'self'", 'blob:'],
        connectSrc: ["'self'"],
        frameAncestors: ["'none'"],
        formAction: ["'self'"],
        baseUri: ["'none'"],
        objectSrc: ["'none'"],
        upgradeInsecureRequests: config.cookieSecure ? [] : null,
      },
    },
    crossOriginEmbedderPolicy: false,
    hsts: config.cookieSecure,
  });
  await app.register(rateLimit, { global: true, max: 600, timeWindow: '1 minute' });
  await app.register(websocket, { options: { maxPayload: 512 * 1024 } });

  // CSRF defence: state-changing API calls must come from our own origin and carry a custom
  // header (which cross-site forms cannot set and cross-origin fetch cannot send without CORS).
  app.addHook('onRequest', async (req, reply) => {
    if (!req.url.startsWith('/api/') || ['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return;
    if (req.headers['x-openpad'] !== '1' || (req.headers.origin && !isAllowedOrigin(req))) {
      return reply.code(403).send({ error: 'forbidden' });
    }
  });

  await app.register(authRoutes, { db });
  await app.register(oidcRoutes, { db });
  await app.register(userRoutes, { db });
  await app.register(problemRoutes, { db, executor });
  await app.register(padRoutes, { db, executor, publicOrigin, isAllowedOrigin });

  app.get('/healthz', async () => ({ ok: true }));

  // For the host's idle-shutdown check (deploy/gcp). Only answered on direct requests: anything that
  // came through a proxy (the wake-up proxy sets X-Forwarded-For) gets a 404.
  app.get('/internal/activity', async (req, reply) => {
    if (req.headers['x-forwarded-for'] !== undefined) return reply.code(404).send({ error: 'not found' });
    return activity.snapshot();
  });

  if (existsSync(config.webDist)) {
    await app.register(fastifyStatic, { root: config.webDist, wildcard: false, maxAge: '1h' });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/') || req.method !== 'GET') return reply.code(404).send({ error: 'not found' });
      return reply.header('cache-control', 'no-cache').sendFile('index.html');
    });
  } else {
    app.log.warn(`web bundle not found at ${config.webDist}; serving API only`);
  }

  return app;
}
