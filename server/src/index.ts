import { buildApp } from './app.ts';
import { config } from './config.ts';
import { openDb } from './db.ts';
import { HttpExecutor } from './executor.ts';
import { seedSamples } from './seed.ts';

const db = openDb(config.dataDir);
if (config.seedSamples) seedSamples(db);

const app = await buildApp({ db, executor: new HttpExecutor() });
if (config.admin.password && !config.admin.passwordHash) {
  app.log.warn('Using plain-text ADMIN_PASSWORD (development only). Set ADMIN_PASSWORD_HASH for real deployments.');
}

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, async () => {
    await app.close();
    db.close();
    process.exit(0);
  });
}

await app.listen({ port: config.port, host: config.host });
