import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { assetUrl } from '../assets.js';
import type { Clock } from '../clock.js';
import type { Config } from '../config.js';
import type { Db } from '../db/pool.js';
import { startCheckout } from '../payments/checkout.js';
import { buildPayUrl } from '../payments/pay-url.js';
import { reserve } from '../reservations/service.js';
import { MAX_UNITS_PER_PLAYER } from '../inventory/limits.js';
import {
  findPlayerPayment,
  findPlayerReservation,
  listActiveReservations,
  listOwnedUnits,
  listPlayerPurchases,
} from '../store/queries.js';
import { currentPlayer, requirePlayer } from './session.js';

/*
 * Player-facing routes (HTTP only: parse, call a service or a query, shape the response).
 * Writes live in the services, reads in store/queries.ts. Every route:
 *  - requires a session (requirePlayer);
 *  - takes the player id ONLY from the session, never from the URL or body;
 *  - scopes every query by that player id, so another player's reservation, payment or
 *    order is indistinguishable from a missing one (404, nothing leaks).
 */

const uuid = z.uuid();
const reserveBody = z.object({ quantity: z.number() });
const purchasesQuery = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(20),
  cursor: z.string().max(200).optional(),
});

// Keyset pagination cursor: "<created_at ISO>|<order id>", base64url-encoded.
const encodeCursor = (createdAt: Date, id: string) => Buffer.from(`${createdAt.toISOString()}|${id}`).toString('base64url');
function decodeCursor(cursor: string): { createdAt: Date; id: string } | null {
  const [iso, id] = Buffer.from(cursor, 'base64url').toString('utf8').split('|');
  const createdAt = new Date(iso ?? '');
  if (Number.isNaN(createdAt.getTime()) || !id || !uuid.safeParse(id).success) return null;
  return { createdAt, id };
}

export function registerStoreRoutes(app: FastifyInstance, deps: { db: Db; clock: Clock; config: Config }): void {
  const { db, clock, config } = deps;
  const auth = { preHandler: requirePlayer(deps) };
  const notFound = { error: 'NOT_FOUND' } as const;

  // Reserve 1-3 units. Errors (not open, sold out, ...) are mapped in app.ts.
  app.post<{ Params: { offerId: string } }>('/api/offers/:offerId/reservations', auth, async (request, reply) => {
    const body = reserveBody.safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: 'INVALID_QUANTITY' });
    const reservation = await reserve(
      { db, clock, reservationTtlMinutes: config.reservationTtlMinutes },
      { offerId: request.params.offerId, playerId: currentPlayer(request).id, quantity: body.data.quantity },
    );
    return reply.code(201).send({
      reservation: {
        id: reservation.id,
        offerId: reservation.offerId,
        quantity: reservation.quantity,
        status: reservation.status,
        expiresAt: reservation.expiresAt,
      },
      // The client computes the countdown from server time, not its own clock.
      serverTime: clock.now(),
    });
  });

  // One reservation of the current player (for the countdown page and reloads).
  app.get<{ Params: { id: string } }>('/api/reservations/:id', auth, async (request, reply) => {
    if (!uuid.safeParse(request.params.id).success) return reply.code(404).send(notFound);
    const now = clock.now();
    const reservation = await findPlayerReservation(db, {
      reservationId: request.params.id,
      playerId: currentPlayer(request).id,
      now,
    });
    if (!reservation) return reply.code(404).send(notFound);
    return { reservation, serverTime: now };
  });

  // Start (or resume) paying for a reservation: returns the provider's pay page URL.
  app.post<{ Params: { id: string } }>('/api/reservations/:id/checkout', auth, async (request) => {
    const checkout = await startCheckout({ db, clock }, { reservationId: request.params.id, playerId: currentPlayer(request).id });
    return {
      paymentId: checkout.paymentId,
      amountCents: checkout.amountCents,
      status: checkout.status,
      expiresAt: checkout.expiresAt,
      payUrl: buildPayUrl(
        {
          providerPublicUrl: config.providerPublicUrl,
          appOrigin: config.appOrigin,
          secret: config.paymentProviderSecret,
          linkTtlMinutes: config.payLinkTtlMinutes,
          now: clock.now(),
        },
        checkout,
      ),
      serverTime: clock.now(),
    };
  });

  // Payment status, polled by the return page after the provider redirect. The redirect
  // itself proves nothing: only this server-side status (set by the webhook) counts.
  app.get<{ Params: { id: string } }>('/api/payments/:id', auth, async (request, reply) => {
    if (!uuid.safeParse(request.params.id).success) return reply.code(404).send(notFound);
    const payment = await findPlayerPayment(db, { paymentId: request.params.id, playerId: currentPlayer(request).id });
    if (!payment) return reply.code(404).send(notFound);
    return { payment };
  });

  // The current player's active reservations (My purchases, the header counter, and the
  // offer cards), plus units already owned per offer for the per-player limit. Both are
  // small (at most one row per offer). Read one after the other: two short indexed queries,
  // without taking a second pooled connection for a request every logged-in page makes.
  app.get('/api/me/reservations', auth, async (request) => {
    const playerId = currentPlayer(request).id;
    const now = clock.now();
    const reservations = await listActiveReservations(db, { playerId, now });
    const owned = await listOwnedUnits(db, playerId);
    return {
      reservations: reservations.map(({ imagePath, ...r }) => ({ ...r, imageUrl: assetUrl(config.assetsBaseUrl, imagePath) })),
      ownedUnits: owned,
      maxUnitsPerOffer: MAX_UNITS_PER_PLAYER,
      serverTime: now,
    };
  });

  // My purchases: only the current player's orders, newest first, keyset-paginated.
  app.get('/api/me/purchases', auth, async (request, reply) => {
    const q = purchasesQuery.safeParse(request.query);
    if (!q.success) return reply.code(400).send({ error: 'INVALID_QUERY' });
    const cursor = q.data.cursor ? decodeCursor(q.data.cursor) : null;
    if (q.data.cursor && !cursor) return reply.code(400).send({ error: 'INVALID_CURSOR' });

    const page = await listPlayerPurchases(db, { playerId: currentPlayer(request).id, limit: q.data.limit, after: cursor });
    const last = page.purchases[page.purchases.length - 1];
    return {
      purchases: page.purchases.map(({ imagePath, ...p }) => ({ ...p, imageUrl: assetUrl(config.assetsBaseUrl, imagePath) })),
      nextCursor: page.hasMore && last ? encodeCursor(last.purchasedAt, last.id) : null,
    };
  });
}
