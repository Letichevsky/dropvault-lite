import Fastify, { type FastifyInstance } from 'fastify';
import type { Clock } from './clock.js';
import type { Config } from './config.js';
import type { Db } from './db/pool.js';

export interface AppDeps {
  config: Config;
  clock: Clock;
  db: Db;
}

/**
 * Builds the Fastify app from explicit dependencies (no globals), so tests can
 * inject a FakeClock and a test database and call routes via app.inject().
 */
export function buildApp(deps: AppDeps): FastifyInstance {
  const app = Fastify({ logger: process.env.NODE_ENV !== 'test' });

  app.get('/api/health', async () => {
    await deps.db.query('SELECT 1');
    // serverTime lets the frontend correct countdowns for browser clock skew.
    return { status: 'ok', serverTime: deps.clock.now().toISOString() };
  });

  return app;
}
