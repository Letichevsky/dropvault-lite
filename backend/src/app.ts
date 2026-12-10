import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import type { Clock } from './clock.js';
import type { Config } from './config.js';
import type { Db } from './db/pool.js';
import { registerWebhookRoutes } from './http/webhook-routes.js';

export interface AppDeps {
  config: Config;
  clock: Clock;
  db: Db;
  /** Defaults to on, except under NODE_ENV=test. Tests pass a capturing logger. */
  logger?: FastifyServerOptions['logger'];
}

/**
 * Builds the Fastify app from explicit dependencies (no globals), so tests can
 * inject a FakeClock and a test database and call routes via app.inject().
 */
export function buildApp(deps: AppDeps): FastifyInstance {
  const app = Fastify({ logger: deps.logger ?? process.env.NODE_ENV !== 'test' });

  // The API speaks JSON only. Fastify also parses text/plain by default; removing it
  // makes any non-JSON body a clear 415 instead of a confusing validation error.
  app.removeContentTypeParser('text/plain');

  // One error shape for the whole API. Body parsing errors (bad JSON, wrong content type,
  // too large) keep their 4xx status; anything unexpected is a 500 without internals.
  app.setErrorHandler((err, request, reply) => {
    const e = err as { code?: string; statusCode?: number; message?: string };
    if (e.code?.startsWith('FST_ERR_CTP_') && e.statusCode && e.statusCode < 500) {
      request.log.warn({ code: e.code, url: request.url }, 'request rejected: malformed body');
      return reply.code(e.statusCode).send({ error: 'MALFORMED_BODY', message: e.message });
    }
    request.log.error({ err }, 'unhandled error');
    return reply.code(500).send({ error: 'INTERNAL' });
  });

  app.get('/api/health', async () => {
    await deps.db.query('SELECT 1');
    // serverTime lets the frontend correct countdowns for browser clock skew.
    return { status: 'ok', serverTime: deps.clock.now().toISOString() };
  });

  registerWebhookRoutes(app, { db: deps.db, clock: deps.clock });

  return app;
}
