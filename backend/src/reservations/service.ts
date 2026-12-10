import type { Clock } from '../clock.js';
import type { Db } from '../db/pool.js';
import { withTransaction, type Tx } from '../db/tx.js';
import { ReservationError } from './errors.js';

/*
 * Inventory model
 * ---------------
 * offers.reserved = units held by active reservations, offers.sold = units in confirmed
 * orders. The database enforces 0 <= reserved, 0 <= sold, sold + reserved <= stock.
 *
 * Locking protocol (all writers follow it, so there are no deadlocks):
 *   1. lock the offer row      (SELECT ... FOR UPDATE)
 *   2. then touch its reservations
 * Every write path that changes an offer's counters takes the offer row lock first.
 * Writes to one offer are therefore serialized; writes to different offers never block
 * each other. Counters on a single row serialize per offer anyway, so taking the lock
 * up front costs no throughput and gives a fixed lock order.
 *
 * Expiry
 * ------
 * A reservation is active while now < expires_at. It is released in two ways, both via
 * releaseExpired() under the offer lock:
 *   - lazily, at the start of every reserve on that offer (correctness never depends
 *     on a background job), and
 *   - by the sweeper, so units return to stock even when nobody touches the offer.
 */

export const MIN_QUANTITY = 1;
export const MAX_QUANTITY = 3;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
  if (!UUID_RE.test(offerId)) throw new ReservationError('OFFER_NOT_FOUND');

  // One timestamp for the whole operation, from the injected clock.
  const now = deps.clock.now();
  const expiresAt = new Date(now.getTime() + deps.reservationTtlMinutes * 60_000);

  try {
    return await withTransaction(deps.db, async (tx) => {
      // Q1. Lock the offer row.
      // FOR UPDATE makes every concurrent writer of this offer wait here until we commit,
      // so the checks and updates below see a stable row. Readers are not blocked.
      const { rows } = await tx.query<{ opens_at: Date }>(
        'SELECT opens_at FROM offers WHERE id = $1 FOR UPDATE',
        [offerId],
      );
      const offer = rows[0];
      if (!offer) throw new ReservationError('OFFER_NOT_FOUND');
      if (offer.opens_at.getTime() > now.getTime()) throw new ReservationError('NOT_OPEN');

      // Q2. Lazy expiry: return units of this offer's reservations whose window ended.
      await releaseExpired(tx, offerId, now);

      // Q3. Take the units and create the reservation in one statement.
      // The UPDATE only matches if enough free units exist (and the drop is open), so it
      // either takes all `quantity` units or none: all-or-nothing. If it matches no row,
      // the INSERT selects from an empty set and inserts nothing.
      // Safety: we hold the offer lock (Q1); the WHERE re-checks the condition anyway, and
      // the CHECK (sold + reserved <= stock) would abort the statement if it were ever
      // violated. Three independent layers.
      const inserted = await tx.query<ReservationRow>(
        `WITH taken AS (
           UPDATE offers
              SET reserved = reserved + $3
            WHERE id = $1
              AND opens_at <= $4
              AND stock - sold - reserved >= $3
           RETURNING id
         )
         INSERT INTO reservations (offer_id, player_id, quantity, status, created_at, expires_at)
         SELECT id, $2, $3, 'active', $4, $5 FROM taken
         RETURNING ${RESERVATION_COLUMNS}`,
        [offerId, playerId, quantity, now, expiresAt],
      );
      const row = inserted.rows[0];
      if (!row) throw new ReservationError('SOLD_OUT');
      return toReservation(row);
    });
  } catch (err) {
    // The partial unique index allows one active reservation per player per offer.
    // The violation aborts the whole statement, including the counter update.
    if (isUniqueViolation(err, 'reservations_one_active_per_player')) {
      throw new ReservationError('ALREADY_RESERVED');
    }
    throw err;
  }
}

/**
 * Q2. Expires this offer's active reservations whose window has ended and returns their
 * units to stock. Returns the number of units released.
 *
 * PRECONDITION: the caller holds the offer row lock (SELECT ... FOR UPDATE).
 *
 * One statement: the CTE flips the reservations to 'expired' and returns their
 * quantities; the outer UPDATE subtracts exactly that sum from offers.reserved.
 * Safety: `status = 'active'` in the WHERE means a reservation is expired at most once,
 * even if two paths race (the second one re-checks the row after the first commits and
 * no longer matches). Under the offer lock such a race cannot even start.
 */
export async function releaseExpired(tx: Tx, offerId: string, now: Date): Promise<number> {
  const { rows } = await tx.query<{ released: number }>(
    `WITH expired AS (
       UPDATE reservations
          SET status = 'expired', closed_at = $2
        WHERE offer_id = $1
          AND status = 'active'
          AND expires_at <= $2
       RETURNING quantity
     )
     UPDATE offers
        SET reserved = reserved - (SELECT sum(quantity) FROM expired)
      WHERE id = $1
        AND EXISTS (SELECT 1 FROM expired)
     RETURNING (SELECT sum(quantity) FROM expired)::int AS released`,
    [offerId, now],
  );
  return rows[0]?.released ?? 0;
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
