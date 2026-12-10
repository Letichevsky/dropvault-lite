import type { Tx } from '../db/tx.js';

/*
 * Every statement that changes an offer's stock counters lives in this file.
 *
 * offers.reserved = units held by active reservations, offers.sold = units in confirmed
 * orders. The database enforces 0 <= reserved, 0 <= sold, sold + reserved <= stock, so a
 * wrong statement aborts its transaction instead of committing oversold stock.
 *
 * Locking protocol, followed by every write path (reserve, sweeper, webhook):
 *   1. lock the offer row (lockOffer)
 *   2. only then touch its reservations and payments
 * One fixed lock order means no deadlocks. Writes to one offer are serialized; writes to
 * different offers never block each other.
 */

export interface LockedOffer {
  opensAt: Date;
}

/**
 * Locks the offer row until the transaction ends. Returns null if it does not exist.
 * FOR UPDATE makes every other writer of this offer wait here; plain reads do not wait.
 */
export async function lockOffer(tx: Tx, offerId: string): Promise<LockedOffer | null> {
  const { rows } = await tx.query<{ opens_at: Date }>('SELECT opens_at FROM offers WHERE id = $1 FOR UPDATE', [
    offerId,
  ]);
  const row = rows[0];
  return row ? { opensAt: row.opens_at } : null;
}

/**
 * THE conditional UPDATE: atomically holds `quantity` free units of an open offer.
 * Used by reserve and by a late succeeded webhook; there is no other way to take stock.
 *
 * It matches only if the drop is open and enough units are free, so it takes all units
 * or none. Returns false if it took nothing. Safe under concurrency on its own (the row
 * is re-checked after any concurrent update commits) and, in addition, callers hold the
 * offer lock and the CHECK constraint is the last line of defense.
 */
export async function takeUnits(tx: Tx, offerId: string, quantity: number, now: Date): Promise<boolean> {
  const { rowCount } = await tx.query(
    `UPDATE offers
        SET reserved = reserved + $2
      WHERE id = $1
        AND opens_at <= $3
        AND stock - sold - reserved >= $2`,
    [offerId, quantity, now],
  );
  return rowCount === 1;
}

/**
 * Moves held units into sold when a purchase is confirmed. Total held + sold is unchanged,
 * so it can never exceed stock; CHECK (reserved >= 0) aborts it if the units were not held.
 * PRECONDITION: the caller holds the offer lock and the units are held for this purchase.
 */
export async function convertReservedToSold(tx: Tx, offerId: string, quantity: number): Promise<void> {
  await tx.query('UPDATE offers SET reserved = reserved - $2, sold = sold + $2 WHERE id = $1', [offerId, quantity]);
}

/**
 * Expires this offer's active reservations whose window has ended and returns their units
 * to stock. Returns the number of units released.
 * PRECONDITION: the caller holds the offer lock.
 *
 * One statement: the CTE flips the reservations to 'expired' and returns their
 * quantities; the outer UPDATE subtracts exactly that sum from offers.reserved.
 * `status = 'active'` in the WHERE means a reservation is expired at most once.
 * Payments are not consulted: a pending payment never keeps units held.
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
