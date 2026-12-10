import type { Clock } from '../clock.js';
import type { Db } from '../db/pool.js';
import { withTransaction } from '../db/tx.js';
import { MAX_UNITS_PER_PLAYER, unitsOfPlayer } from '../inventory/limits.js';
import { lockOffer, releaseExpired, takeUnits } from '../inventory/stock.js';
import { ReservationError } from './errors.js';
import { isUuid } from '../validation.js';

/*
 * Reservation flow. Stock counters are changed only through src/inventory/stock.ts,
 * which also documents the locking protocol (offer row first, then its reservations).
 *
 * Expiry: a reservation holds units while now < expires_at. Units are released by
 * releaseExpired() under the offer lock, from two places:
 *   - lazily, at the start of every reserve on that offer (correctness never depends
 *     on a background job), and
 *   - by the sweeper, so units return to stock even when nobody touches the offer.
 */

export const MIN_QUANTITY = 1;
export const MAX_QUANTITY = 3;

export interface Reservation {
  id: string;
  offerId: string;
  playerId: string;
  quantity: number;
  status: 'active' | 'completed' | 'expired';
  createdAt: Date;
  expiresAt: Date;
}

export interface ReserveInput {
  offerId: string;
  playerId: string;
  quantity: number;
}

export interface ReservationDeps {
  db: Db;
  clock: Clock;
  reservationTtlMinutes: number;
}

interface ReservationRow {
  id: string;
  offer_id: string;
  player_id: string;
  quantity: number;
  status: Reservation['status'];
  created_at: Date;
  expires_at: Date;
}

const RESERVATION_COLUMNS = 'id, offer_id, player_id, quantity, status, created_at, expires_at';

function toReservation(r: ReservationRow): Reservation {
  return {
    id: r.id,
    offerId: r.offer_id,
    playerId: r.player_id,
    quantity: r.quantity,
    status: r.status,
    createdAt: r.created_at,
    expiresAt: r.expires_at,
  };
}

/**
 * Reserves 1-3 units of an offer for a player, all-or-nothing.
 * Throws ReservationError for expected outcomes (not open, sold out, ...).
 */
export async function reserve(deps: ReservationDeps, input: ReserveInput): Promise<Reservation> {
  const { offerId, playerId, quantity } = input;
  if (!Number.isInteger(quantity) || quantity < MIN_QUANTITY || quantity > MAX_QUANTITY) {
    throw new ReservationError('INVALID_QUANTITY');
  }
  if (!isUuid(offerId)) throw new ReservationError('OFFER_NOT_FOUND');

  // One timestamp for the whole operation, from the injected clock.
  const now = deps.clock.now();
  const expiresAt = new Date(now.getTime() + deps.reservationTtlMinutes * 60_000);

  try {
    return await withTransaction(deps.db, async (tx) => {
      // Q1. Lock the offer row: concurrent writers of this offer queue here.
      const offer = await lockOffer(tx, offerId);
      if (!offer) throw new ReservationError('OFFER_NOT_FOUND');
      if (offer.opensAt.getTime() > now.getTime()) throw new ReservationError('NOT_OPEN');

      // Q2. Lazy expiry: return units of this offer's reservations whose window ended.
      await releaseExpired(tx, offerId, now);

      // Q2b. One active reservation per player per offer: answer ALREADY_RESERVED whatever
      // the stock level. Race-free because every reserve on this offer holds the offer lock;
      // the partial unique index (Q4) stays as the last line of defense. Uses that index.
      const existing = await tx.query<{ id: string }>(
        `SELECT id FROM reservations WHERE offer_id = $1 AND player_id = $2 AND status = 'active'`,
        [offerId, playerId],
      );
      if (existing.rows[0]) throw new ReservationError('ALREADY_RESERVED', existing.rows[0].id);

      // Q2c. Per-player limit, under the same offer lock (see inventory/limits.ts): units
      // already owned plus this request must stay within the limit. Checked before stock,
      // so the answer does not depend on how much is left.
      const remaining = MAX_UNITS_PER_PLAYER - (await unitsOfPlayer(tx, offerId, playerId));
      if (quantity > remaining) throw new ReservationError('LIMIT_REACHED', undefined, Math.max(remaining, 0));

      // Q3. The conditional UPDATE: take all `quantity` units or none.
      if (!(await takeUnits(tx, offerId, quantity, now))) throw new ReservationError('SOLD_OUT');

      // Q4. Record the hold. Same transaction: if this fails (e.g. the player already has
      // an active reservation), the counter update above is rolled back with it.
      const inserted = await tx.query<ReservationRow>(
        `INSERT INTO reservations (offer_id, player_id, quantity, status, created_at, expires_at)
         VALUES ($1, $2, $3, 'active', $4, $5)
         RETURNING ${RESERVATION_COLUMNS}`,
        [offerId, playerId, quantity, now, expiresAt],
      );
      return toReservation(inserted.rows[0]!);
    });
  } catch (err) {
    // The partial unique index allows one active reservation per player per offer; the
    // violation aborts the transaction, including the counter update. Defense in depth:
    // unreachable while lockOffer() uses FOR UPDATE, because any concurrent reservation
    // insert holds FOR KEY SHARE on the offer through its foreign key and conflicts with it
    // (verified; see the reservations test). It becomes reachable if the lock is ever relaxed
    // to FOR NO KEY UPDATE, and then still answers correctly.
    if (isUniqueViolation(err, 'reservations_one_active_per_player')) {
      // Look up the reservation that won, so the client can link to it.
      const winner = await deps.db.query<{ id: string }>(
        `SELECT id FROM reservations WHERE offer_id = $1 AND player_id = $2 AND status = 'active'`,
        [offerId, playerId],
      );
      throw new ReservationError('ALREADY_RESERVED', winner.rows[0]?.id);
    }
    throw err;
  }
}

/**
 * Sweeper pass: releases expired reservations across all offers, so units return to
 * stock even if nobody reserves that offer again. Returns units released.
 *
 * Each offer is handled in its own short transaction following the same locking
 * protocol as reserve(). SKIP LOCKED: if a request holds the offer right now, skip it -
 * that request runs the same lazy expiry itself, and the next pass will catch the rest.
 * The sweeper therefore never queues behind live traffic. Running it on several backend
 * instances at once is safe for the same reason.
 */
export async function sweepExpired(deps: Pick<ReservationDeps, 'db' | 'clock'>, batchSize = 100): Promise<number> {
  const now = deps.clock.now();
  // Uses the partial index on active reservations; LIMIT bounds the work per pass.
  const due = await deps.db.query<{ offer_id: string }>(
    `SELECT DISTINCT offer_id FROM reservations
      WHERE status = 'active' AND expires_at <= $1
      LIMIT $2`,
    [now, batchSize],
  );

  let released = 0;
  for (const { offer_id: offerId } of due.rows) {
    released += await withTransaction(deps.db, async (tx) => {
      // Same lock as lockOffer(), but SKIP LOCKED: never wait behind live traffic.
      const locked = await tx.query('SELECT 1 FROM offers WHERE id = $1 FOR UPDATE SKIP LOCKED', [offerId]);
      if (locked.rowCount === 0) return 0;
      return releaseExpired(tx, offerId, now);
    });
  }
  return released;
}

function isUniqueViolation(err: unknown, constraint: string): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    (err as { code?: unknown }).code === '23505' &&
    (err as { constraint?: unknown }).constraint === constraint
  );
}
