import { buildApp } from './app.js';
import { SystemClock } from './clock.js';
import { loadConfig } from './config.js';
import { migrate } from './db/migrate.js';
import { createPool } from './db/pool.js';
import { seedIfEmpty } from './db/seed.js';
import { purgeExpiredSessions } from './auth/sessions.js';
import { purgeExpiredThrottle } from './auth/throttle.js';
import { startPeriodicJob } from './periodic.js';
import { sweepExpired } from './reservations/service.js';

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

  const jobs = [
    // Returns units of expired reservations to stock (correctness does not depend on it).
    startPeriodicJob({
      name: 'reservation-sweeper',
      intervalMs: config.sweeperIntervalMs,
      log: app.log,
      run: () => sweepExpired({ db, clock }),
    }),
    // Keeps auth tables small: expired sessions and finished throttle windows.
    startPeriodicJob({
      name: 'auth-cleanup',
      intervalMs: 60_000,
      log: app.log,
      run: async () =>
        (await purgeExpiredSessions(db, clock)) +
        (await purgeExpiredThrottle(db, clock, config.loginThrottle.windowMinutes)),
    }),
  ];

  const shutdown = async (signal: string): Promise<void> => {
    app.log.info(`${signal} received, shutting down`);
    await Promise.all(jobs.map((j) => j.stop()));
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
