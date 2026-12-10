import { buildApp } from './app.js';
import { SystemClock } from './clock.js';
import { loadConfig } from './config.js';
import { migrate } from './db/migrate.js';
import { createPool } from './db/pool.js';
import { seedIfEmpty } from './db/seed.js';
import { startSweeper } from './reservations/sweeper.js';

async function main(): Promise<void> {
  const config = loadConfig();
  const clock = new SystemClock();
  const db = createPool(config.databaseUrl, config.dbPool);
  const app = buildApp({ config, clock, db });

  // Schema and demo data are ready on the first `docker compose up`, no manual step.
  const applied = await migrate(db, clock);
  app.log.info({ applied }, 'migrations done');
  const seeded = await seedIfEmpty(db, clock);
  app.log.info({ seeded }, seeded ? 'seed data inserted' : 'seed skipped: database not empty');

  const sweeper = startSweeper({ db, clock, log: app.log }, config.sweeperIntervalMs);

  const shutdown = async (signal: string): Promise<void> => {
    app.log.info(`${signal} received, shutting down`);
    await sweeper.stop();
    await app.close();
    await db.end();
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));

  await app.listen({ host: config.host, port: config.port });
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
