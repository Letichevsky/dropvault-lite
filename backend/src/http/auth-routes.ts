import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Clock } from '../clock.js';
import type { Config } from '../config.js';
import type { Db } from '../db/pool.js';
import { login } from '../auth/login.js';
import { deleteSession } from '../auth/sessions.js';
import { currentPlayer, requirePlayer, SESSION_COOKIE, sessionCookieOptions } from './session.js';

const loginBody = z.object({
  username: z.string().min(1).max(64),
  password: z.string().min(1).max(256),
});

// One message for every credential failure: never say whether the username or the
// password was wrong.
const INVALID_CREDENTIALS = { error: 'INVALID_CREDENTIALS', message: 'Invalid username or password' } as const;

export function registerAuthRoutes(app: FastifyInstance, deps: { db: Db; clock: Clock; config: Config }): void {
  const { config } = deps;

  app.post('/api/auth/login', { bodyLimit: 4 * 1024 }, async (request, reply) => {
    const parsed = loginBody.safeParse(request.body);
    // A malformed login gets the same answer as wrong credentials.
    if (!parsed.success) return reply.code(401).send(INVALID_CREDENTIALS);

    const result = await login(
      { db: deps.db, clock: deps.clock, throttle: config.loginThrottle, sessionTtlHours: config.sessionTtlHours },
      { ...parsed.data, ip: request.ip },
    );
    if (!result.ok && result.reason === 'throttled') {
      request.log.warn({ ip: request.ip }, 'login throttled');
      return reply
        .code(429)
        .header('retry-after', String(result.retryAfterSeconds))
        .send({ error: 'TOO_MANY_ATTEMPTS', message: 'Too many login attempts. Try again later.' });
    }
    if (!result.ok) {
      request.log.info({ ip: request.ip }, 'login failed');
      return reply.code(401).send(INVALID_CREDENTIALS);
    }

    // A login in a browser that already had a session replaces it: the old session is
    // deleted, which also closes live streams bound to it (another player may be logging in
    // on the same device).
    const previous = request.cookies[SESSION_COOKIE];
    if (previous) await deleteSession(deps.db, previous);

    reply.setCookie(SESSION_COOKIE, result.token, sessionCookieOptions(config, config.sessionTtlHours * 3600));
    return { player: result.player };
  });

  app.post('/api/auth/logout', async (request, reply) => {
    const token = request.cookies[SESSION_COOKIE];
    if (token) await deleteSession(deps.db, token);
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return reply.code(204).send();
  });

  app.get('/api/auth/me', { preHandler: requirePlayer(deps) }, async (request) => ({
    player: currentPlayer(request),
  }));
}
