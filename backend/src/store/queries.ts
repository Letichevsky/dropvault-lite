import type { Db } from '../db/pool.js';

/*
 * Read side of the player-facing API. Writes (reserve, checkout, webhook) live in their
 * services; the reads the routes need live here, so routes only do HTTP: parse, call, shape.
 *
 * Every query is scoped by the player id taken from the session: another player's row is
 * indistinguishable from a missing one (null). All reads are single indexed queries.
 */

export interface PlayerReservation {
  id: string;
  offerId: string;
  offerName: string;
  quantity: number;
  /** Effective status: an active reservation whose window has ended reads as expired. */
  status: 'active' | 'completed' | 'expired';
  expiresAt: Date;
  payment: { id: string; status: string } | null;
}

export async function findPlayerReservation(
  db: Db,
  input: { reservationId: string; playerId: string; now: Date },
): Promise<PlayerReservation | null> {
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
    [input.reservationId, input.playerId],
  );
  const r = rows[0];
  if (!r) return null;
  // A window that has ended is reported as expired even before the sweeper runs.
  const status = r.status === 'active' && r.expires_at.getTime() <= input.now.getTime() ? 'expired' : r.status;
  return {
    id: r.id,
    offerId: r.offer_id,
    offerName: r.offer_name,
    quantity: r.quantity,
    status,
    expiresAt: r.expires_at,
    payment: r.payment_id ? { id: r.payment_id, status: r.payment_status! } : null,
  };
}

export interface PlayerPayment {
  id: string;
  status: string;
  reservationId: string;
  order: { id: string; status: string } | null;
}

export async function findPlayerPayment(
  db: Db,
  input: { paymentId: string; playerId: string },
): Promise<PlayerPayment | null> {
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
    [input.paymentId, input.playerId],
  );
  const p = rows[0];
  if (!p) return null;
  return {
    id: p.id,
    status: p.status,
    reservationId: p.reservation_id,
    order: p.order_id ? { id: p.order_id, status: p.order_status! } : null,
  };
}

export interface PlayerPurchase {
  id: string;
  offerId: string;
  offerName: string;
  category: string;
  /** Root-relative path as stored; the route turns it into a public URL. */
  imagePath: string | null;
  gameName: string;
  quantity: number;
  amountCents: number;
  status: string;
  purchasedAt: Date;
  coins: number | null;
}

/**
 * One page of the player's orders, newest first, keyset-paginated on (created_at, id).
 * Uses orders_player_idx (player_id, created_at DESC). Fetches one extra row to know whether
 * there is a next page, without a COUNT(*).
 */
export async function listPlayerPurchases(
  db: Db,
  input: { playerId: string; limit: number; after: { createdAt: Date; id: string } | null },
): Promise<{ purchases: PlayerPurchase[]; hasMore: boolean }> {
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
    coins: number | null;
  }>(
    `SELECT o.id, o.offer_id, f.name AS offer_name, f.category, f.image_url, g.name AS game_name,
            o.quantity, o.amount_cents, o.status, o.created_at, f.coins
       FROM orders o
       JOIN offers f ON f.id = o.offer_id
       JOIN games g ON g.id = f.game_id
      WHERE o.player_id = $1
        AND ($2::timestamptz IS NULL OR (o.created_at, o.id) < ($2, $3::uuid))
      ORDER BY o.created_at DESC, o.id DESC
      LIMIT $4`,
    [input.playerId, input.after?.createdAt ?? null, input.after?.id ?? null, input.limit + 1],
  );
  return {
    purchases: rows.slice(0, input.limit).map((r) => ({
      id: r.id,
      offerId: r.offer_id,
      offerName: r.offer_name,
      category: r.category,
      imagePath: r.image_url,
      gameName: r.game_name,
      quantity: r.quantity,
      amountCents: r.amount_cents,
      status: r.status,
      purchasedAt: r.created_at,
      coins: r.coins,
    })),
    hasMore: rows.length > input.limit,
  };
}
