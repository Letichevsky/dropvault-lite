import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { assetUrl } from '../assets.js';
import type { Clock } from '../clock.js';
import type { Config } from '../config.js';
import type { Db } from '../db/pool.js';
import { startCheckout } from '../payments/checkout.js';
import { buildPayUrl } from '../payments/pay-url.js';
import { reserve } from '../reservations/service.js';
import { currentPlayer, requirePlayer } from './session.js';

/*
 * Player-facing routes. Every one of them:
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
    const { rows } = await db.query<{
      id: string;
      offer_id: string;
      offer_name: string;
      quantity: number;
      status: 'active' | 'completed' | 'expired';
      expires_at: Date;
      payment_id: string | null;
      payment_status: string | null;
    }>(
      `SELECT r.id, r.offer_id, o.name AS offer_name, r.quantity, r.status, r.expires_at,
              p.id AS payment_id, p.status AS payment_status
         FROM reservations r
         JOIN offers o ON o.id = r.offer_id
         LEFT JOIN payments p ON p.reservation_id = r.id
        WHERE r.id = $1 AND r.player_id = $2`,
      [request.params.id, currentPlayer(request).id],
    );
    const r = rows[0];
    if (!r) return reply.code(404).send(notFound);
    // A window that has ended is reported as expired even before the sweeper runs.
    const status = r.status === 'active' && r.expires_at.getTime() <= now.getTime() ? 'expired' : r.status;
    return {
      reservation: {
        id: r.id,
        offerId: r.offer_id,
        offerName: r.offer_name,
        quantity: r.quantity,
        status,
        expiresAt: r.expires_at,
        payment: r.payment_id ? { id: r.payment_id, status: r.payment_status } : null,
      },
      serverTime: now,
    };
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
    const { rows } = await db.query<{
      id: string;
      status: string;
      reservation_id: string;
      order_id: string | null;
      order_status: string | null;
    }>(
      `SELECT p.id, p.status, p.reservation_id, o.id AS order_id, o.status AS order_status
         FROM payments p
         LEFT JOIN orders o ON o.payment_id = p.id
        WHERE p.id = $1 AND p.player_id = $2`,
      [request.params.id, currentPlayer(request).id],
    );
    const p = rows[0];
    if (!p) return reply.code(404).send(notFound);
    return {
      payment: {
        id: p.id,
        status: p.status,
        reservationId: p.reservation_id,
        order: p.order_id ? { id: p.order_id, status: p.order_status } : null,
      },
    };
  });

  // My purchases: only the current player's orders, newest first, keyset-paginated.
  app.get('/api/me/purchases', auth, async (request, reply) => {
    const q = purchasesQuery.safeParse(request.query);
    if (!q.success) return reply.code(400).send({ error: 'INVALID_QUERY' });
    const cursor = q.data.cursor ? decodeCursor(q.data.cursor) : null;
    if (q.data.cursor && !cursor) return reply.code(400).send({ error: 'INVALID_CURSOR' });

    // Uses orders_player_idx (player_id, created_at DESC). Fetches one extra row to know
    // whether there is a next page, without a COUNT(*).
    const { rows } = await db.query<{
      id: string;
      offer_id: string;
      offer_name: string;
      category: string;
      image_url: string | null;
      game_name: string;
      quantity: number;
      amount_cents: number;
      status: string;
      created_at: Date;
    }>(
      `SELECT o.id, o.offer_id, f.name AS offer_name, f.category, f.image_url, g.name AS game_name,
              o.quantity, o.amount_cents, o.status, o.created_at
         FROM orders o
         JOIN offers f ON f.id = o.offer_id
         JOIN games g ON g.id = f.game_id
        WHERE o.player_id = $1
          AND ($2::timestamptz IS NULL OR (o.created_at, o.id) < ($2, $3::uuid))
        ORDER BY o.created_at DESC, o.id DESC
        LIMIT $4`,
      [currentPlayer(request).id, cursor?.createdAt ?? null, cursor?.id ?? null, q.data.limit + 1],
    );
    const page = rows.slice(0, q.data.limit);
    const last = page[page.length - 1];
    return {
      purchases: page.map((r) => ({
        id: r.id,
        offerId: r.offer_id,
        offerName: r.offer_name,
        category: r.category,
        imageUrl: assetUrl(config.assetsBaseUrl, r.image_url),
        gameName: r.game_name,
        quantity: r.quantity,
        amountCents: r.amount_cents,
        status: r.status,
        purchasedAt: r.created_at,
      })),
      nextCursor: rows.length > q.data.limit && last ? encodeCursor(last.created_at, last.id) : null,
    };
  });
}
