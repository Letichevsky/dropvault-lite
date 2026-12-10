import type { FastifyInstance } from 'fastify';
import type { Clock } from '../clock.js';
import type { Db } from '../db/pool.js';
import { findSessionPlayer } from '../auth/sessions.js';
import type { LiveHub } from '../live/hub.js';
import { SESSION_COOKIE } from './session.js';

/**
 * GET /api/events: the live update stream (Server-Sent Events).
 * Open to everyone for stock; if the request carries a valid session cookie, the stream
 * also receives that player's own payment events. The player comes only from the session.
 */
export function registerEventsRoute(app: FastifyInstance, deps: { db: Db; clock: Clock; hub: LiveHub }): void {
  const { db, clock, hub } = deps;

  app.get('/api/events', async (request, reply) => {
    const token = request.cookies[SESSION_COOKIE];
    const player = token ? await findSessionPlayer(db, clock, token) : null;

    // Limits are checked and the stream opened with no await in between, so concurrent
    // requests cannot both pass a limit that only one of them fits under.
    const admission = hub.admit(request.ip);
    if (!admission.ok) {
      return reply.code(admission.status).header('retry-after', '5').send({ error: admission.error });
    }

    // From here the route owns the raw response; Fastify's onSend hooks do not run.
    reply.hijack();
    reply.raw.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store',
      connection: 'keep-alive',
      // Tells nginx (frontend step) not to buffer the stream.
      'x-accel-buffering': 'no',
    });
    hub.open(reply.raw, request.ip, player?.id ?? null);
  });
}
