import cookie from '@fastify/cookie';
import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import type { Clock } from './clock.js';
import type { Config } from './config.js';
import type { Db } from './db/pool.js';
import { registerAdminRoutes } from './http/admin-routes.js';
import { registerAuthRoutes } from './http/auth-routes.js';
import { csrfGuard } from './http/csrf.js';
import { registerEventsRoute } from './http/events-route.js';
import { registerOfferRoutes } from './http/offer-routes.js';
import { registerStoreRoutes } from './http/store-routes.js';
import { registerWebhookRoutes } from './http/webhook-routes.js';
import { CheckoutError, type CheckoutErrorCode } from './payments/errors.js';
import { LiveHub, type LiveHubOptions } from './live/hub.js';
import { ReservationError, type ReservationErrorCode } from './reservations/errors.js';

export interface AppDeps {
  config: Config;
  clock: Clock;
  db: Db;
  /** Defaults to on, except under NODE_ENV=test. Tests pass a capturing logger. */
  logger?: FastifyServerOptions['logger'];
  /** Live updates (SSE): on in production, off by default so most tests open no streams. */
  live?: boolean;
}

declare module 'fastify' {
  interface FastifyInstance {
    /** The live update hub, when live updates are on. Fed by the LISTEN connection. */
    live: LiveHub | null;
  }
}

// Expected business outcomes -> HTTP status. The code is returned as-is for the client.
const RESERVATION_STATUS: Record<ReservationErrorCode, number> = {
  INVALID_QUANTITY: 400,
  OFFER_NOT_FOUND: 404,
  NOT_OPEN: 409,
  SOLD_OUT: 409,
  ALREADY_RESERVED: 409,
  LIMIT_REACHED: 409,
};
const CHECKOUT_STATUS: Record<CheckoutErrorCode, number> = {
  RESERVATION_NOT_FOUND: 404,
  RESERVATION_EXPIRED: 409,
  ALREADY_PAID: 409,
};

/**
 * Builds the Fastify app from explicit dependencies (no globals), so tests can
 * inject a FakeClock and a test database and call routes via app.inject().
 */
export function buildApp(deps: AppDeps): FastifyInstance {
  const app = Fastify({
    logger: deps.logger ?? process.env.NODE_ENV !== 'test',
    // Only trusted proxies may set the client IP (used by login rate limiting).
    trustProxy: deps.config.trustProxy,
    // A request must arrive completely within this time (408 otherwise). Verified in Node 24:
    // the limit only takes effect when passed to http.createServer (the `http` options), and
    // Fastify then assigns its own `requestTimeout` (default 0) to the server, so both must
    // carry the value. Node checks it every connectionsCheckingInterval (30 s by default).
    requestTimeout: deps.config.httpRequestTimeoutMs,
    http: {
      requestTimeout: deps.config.httpRequestTimeoutMs,
      connectionsCheckingInterval: Math.min(deps.config.httpRequestTimeoutMs, 5_000),
    },
  });

  app.register(cookie);
  app.decorateRequest('player', null);

  // The API speaks JSON only. Fastify also parses text/plain by default; removing it
  // makes any non-JSON body a clear 415 instead of a confusing validation error.
  app.removeContentTypeParser('text/plain');

  app.addHook('onRequest', csrfGuard(deps.config.appOrigin));

  // API responses carry live stock, sessions and player data: never stored by browsers or
  // proxies unless a route opts in explicitly (e.g. the games list).
  app.addHook('onSend', async (request, reply) => {
    if (request.url.startsWith('/api/') && !reply.hasHeader('cache-control')) reply.header('cache-control', 'no-store');
  });

  // One error shape for the whole API.
  app.setErrorHandler((err, request, reply) => {
    if (err instanceof ReservationError) {
      return reply
        .code(RESERVATION_STATUS[err.code])
        .send({
          error: err.code,
          ...(err.reservationId ? { reservationId: err.reservationId } : {}),
          ...(err.remaining !== undefined ? { remaining: err.remaining } : {}),
        });
    }
    if (err instanceof CheckoutError) return reply.code(CHECKOUT_STATUS[err.code]).send({ error: err.code });
    const e = err as { code?: string; statusCode?: number; message?: string };
    // Body parsing errors (bad JSON, wrong content type, too large) keep their 4xx status.
    if (e.code?.startsWith('FST_ERR_CTP_') && e.statusCode && e.statusCode < 500) {
      request.log.warn({ code: e.code, url: request.url }, 'request rejected: malformed body');
      return reply.code(e.statusCode).send({ error: 'MALFORMED_BODY', message: e.message });
    }
    // Anything unexpected: 500 without internals.
    request.log.error({ err }, 'unhandled error');
    return reply.code(500).send({ error: 'INTERNAL' });
  });

  app.get('/api/health', async () => {
    await deps.db.query('SELECT 1');
    // serverTime lets the frontend correct countdowns for browser clock skew.
    return { status: 'ok', serverTime: deps.clock.now().toISOString() };
  });

  registerOfferRoutes(app, deps);
  registerAuthRoutes(app, deps);
  registerStoreRoutes(app, deps);
  registerAdminRoutes(app, deps);
  registerWebhookRoutes(app, deps);

  const live = deps.live
    ? new LiveHub({ db: deps.db, clock: deps.clock, log: app.log, ...deps.config.sse } satisfies LiveHubOptions)
    : null;
  app.decorate('live', live);
  if (live) {
    registerEventsRoute(app, { db: deps.db, clock: deps.clock, hub: live });
    // Streams never finish by themselves: end them before Fastify waits for in-flight
    // requests, or app.close() (and the shutdown) would hang on them.
    app.addHook('preClose', async () => live.closeAll());
  }

  return app;
}
