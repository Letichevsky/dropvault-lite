import { buildApp } from './app.js';
import { purgeExpiredSessions } from './auth/sessions.js';
import { purgeExpiredThrottle } from './auth/throttle.js';
import { SystemClock } from './clock.js';
import { loadConfig } from './config.js';
import { migrate } from './db/migrate.js';
import { createPool } from './db/pool.js';
import { seedIfEmpty } from './db/seed.js';
import { createGracefulShutdown } from './lifecycle.js';
import { LIVE_CHANNELS } from './live/hub.js';
import { createPgListener } from './live/listener.js';
import { startPeriodicJob } from './periodic.js';
import { sweepExpired } from './reservations/service.js';

async function main(): Promise<void> {
  const config = loadConfig();
  const clock = new SystemClock();
  const db = createPool(config.databaseUrl, config.dbPool);
  const app = buildApp({ config, clock, db, live: true });
  const hub = app.live!;
  const listener = createPgListener({
    connectionString: config.databaseUrl,
    channels: LIVE_CHANNELS,
    onNotification: (channel, payload) => hub.onNotification(channel, payload),
    onResync: () => hub.onResync(),
    log: app.log,
  });

  // Schema and demo data are ready on the first `docker compose up`, no manual step.
  const applied = await migrate(db, clock);
  app.log.info({ applied }, 'migrations done');
  const seeded = await seedIfEmpty(db, clock);
  app.log.info({ seeded }, seeded ? 'seed data inserted' : 'seed skipped: database not empty');
  await listener.start();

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

  // Order matters: stop background work, stop HTTP (live streams end in preClose, then
  // in-flight requests finish), stop listening, then close the pool nobody uses any more.
  const shutdown = createGracefulShutdown({
    deadlineMs: config.shutdownDeadlineMs,
    log: app.log,
    exit: (code) => process.exit(code),
    steps: [
      { name: 'background jobs', run: async () => void (await Promise.all(jobs.map((j) => j.stop()))) },
      // preClose ends the live streams first, then in-flight requests finish.
      { name: 'http server', run: () => app.close() },
      { name: 'live listener', run: () => listener.stop() },
      { name: 'database pool', run: () => db.end() },
    ],
  });
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));

  await app.listen({ host: config.host, port: config.port });
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
