// Brings in the request.cookies / reply.setCookie types.
import type {} from '@fastify/cookie';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Clock } from '../clock.js';
import type { Config } from '../config.js';
import type { Db } from '../db/pool.js';
import { findSessionPlayer, type SessionPlayer } from '../auth/sessions.js';

export const SESSION_COOKIE = 'dv_session';

declare module 'fastify' {
  interface FastifyRequest {
    /** Set by requirePlayer for authenticated routes. */
    player: SessionPlayer | null;
  }
}

/**
 * Cookie attributes:
 * - HttpOnly: page scripts (and any XSS) cannot read the token.
 * - SameSite=Lax: the browser does not send it on cross-site POST/fetch (first CSRF layer).
 * - Secure: HTTPS only (on in production, off for local plain-HTTP Docker).
 * - Path=/ and no Domain: sent only to this exact host.
 */
export function sessionCookieOptions(config: Config, maxAgeSeconds: number) {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: config.cookieSecure,
    path: '/',
    maxAge: maxAgeSeconds,
  };
}

/** preHandler for routes that need a logged-in player. The identity comes only from the session. */
export function requirePlayer(deps: { db: Db; clock: Clock }) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    const token = request.cookies[SESSION_COOKIE];
    const player = token ? await findSessionPlayer(deps.db, deps.clock, token) : null;
    if (!player) return reply.code(401).send({ error: 'UNAUTHENTICATED' });
    request.player = player;
  };
}

/** For handlers behind requirePlayer. */
export function currentPlayer(request: FastifyRequest): SessionPlayer {
  if (!request.player) throw new Error('requirePlayer did not run for this route');
  return request.player;
}
