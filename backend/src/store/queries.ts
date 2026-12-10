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
  /**
   * The order this reservation led to, if any. A payment that arrives after the window
   * ended can still confirm an order (units still free) while the reservation stays
   * expired, so the outcome is read from the order, not from the reservation status.
   */
  order: { id: string; status: 'confirmed' | 'refund_required' } | null;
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
    order_id: string | null;
    order_status: 'confirmed' | 'refund_required' | null;
  }>(
    `SELECT r.id, r.offer_id, o.name AS offer_name, r.quantity, r.status, r.expires_at,
            p.id AS payment_id, p.status AS payment_status,
            ord.id AS order_id, ord.status AS order_status
       FROM reservations r
       JOIN offers o ON o.id = r.offer_id
       LEFT JOIN payments p ON p.reservation_id = r.id
       LEFT JOIN orders ord ON ord.reservation_id = r.id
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
    order: r.order_id ? { id: r.order_id, status: r.order_status! } : null,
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

export interface ActiveReservation {
  id: string;
  offerId: string;
  offerName: string;
  category: string;
  /** Root-relative path as stored; the route turns it into a public URL. */
  imagePath: string | null;
  gameName: string;
  quantity: number;
  amountCents: number;
  coins: number | null;
  expiresAt: Date;
}

/** Upper bound of the active reservations list; a player has at most one per offer. */
export const ACTIVE_RESERVATIONS_LIMIT = 100;

/**
 * The player's reservations that still hold units (window not over), soonest to end first.
 * An active row whose window has ended (not swept yet) is left out: it holds nothing.
 * Uses reservations_player_idx; bounded, since there is at most one per offer.
 */
export async function listActiveReservations(
  db: Db,
  input: { playerId: string; now: Date },
): Promise<ActiveReservation[]> {
  const { rows } = await db.query<{
    id: string;
    offer_id: string;
    offer_name: string;
    category: string;
    image_url: string | null;
    game_name: string;
    quantity: number;
    price_cents: number;
    coins: number | null;
    expires_at: Date;
  }>(
    `SELECT r.id, r.offer_id, f.name AS offer_name, f.category, f.image_url, g.name AS game_name,
            r.quantity, f.price_cents, f.coins, r.expires_at
       FROM reservations r
       JOIN offers f ON f.id = r.offer_id
       JOIN games g ON g.id = f.game_id
      WHERE r.player_id = $1 AND r.status = 'active' AND r.expires_at > $2
      ORDER BY r.expires_at, r.id
      LIMIT $3`,
    [input.playerId, input.now, ACTIVE_RESERVATIONS_LIMIT],
  );
  return rows.map((r) => ({
    id: r.id,
    offerId: r.offer_id,
    offerName: r.offer_name,
    category: r.category,
    imagePath: r.image_url,
    gameName: r.game_name,
    quantity: r.quantity,
    // The same amount checkout fixes on the payment (price x quantity, from the server).
    amountCents: r.price_cents * r.quantity,
    coins: r.coins,
    expiresAt: r.expires_at,
  }));
}

/**
 * Units the player owns per offer (confirmed orders), for offers that still have units to
 * sell: the client caps its quantity picker with it. At most one row per offer.
 */
export async function listOwnedUnits(db: Db, playerId: string): Promise<Array<{ offerId: string; units: number }>> {
  const { rows } = await db.query<{ offer_id: string; units: number }>(
    `SELECT o.offer_id, sum(o.quantity)::int AS units
       FROM orders o
       JOIN offers f ON f.id = o.offer_id
      WHERE o.player_id = $1 AND o.status = 'confirmed' AND f.sold < f.stock
      GROUP BY o.offer_id`,
    [playerId],
  );
  return rows.map((r) => ({ offerId: r.offer_id, units: r.units }));
}
