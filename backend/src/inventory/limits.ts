import type { Tx } from '../db/tx.js';

/*
 * Per-player purchase limit (optional item of the brief): at most MAX_UNITS_PER_PLAYER units
 * of one offer per player in total, counting units the player holds (active reservation)
 * and owns (confirmed orders). Orders marked refund_required do not count: the player paid
 * but received no units.
 *
 * Atomicity: every caller holds the offer lock (lockOffer, FOR UPDATE) and has already
 * released expired reservations of the offer. Every write that can change the count (a
 * reserve, a confirming webhook) takes the same lock first, so the count cannot change
 * between the check and the write: two parallel requests are serialized on the offer row
 * and the second one sees the first one's units.
 */

export const MAX_UNITS_PER_PLAYER = 3;

/** Units of the offer the player holds or owns. PRECONDITION: the caller holds the offer lock. */
export async function unitsOfPlayer(tx: Tx, offerId: string, playerId: string): Promise<number> {
  const { rows } = await tx.query<{ units: number }>(
    `SELECT (SELECT COALESCE(sum(quantity), 0) FROM reservations
              WHERE offer_id = $1 AND player_id = $2 AND status = 'active')
          + (SELECT COALESCE(sum(quantity), 0) FROM orders
              WHERE offer_id = $1 AND player_id = $2 AND status = 'confirmed') AS units`,
    [offerId, playerId],
  );
  return Number(rows[0]!.units);
}
