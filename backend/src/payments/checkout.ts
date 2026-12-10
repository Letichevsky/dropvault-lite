import type { Clock } from '../clock.js';
import type { Db } from '../db/pool.js';
import { CheckoutError } from './errors.js';

/*
 * Payment model: one payment intent per reservation (the Stripe PaymentIntent pattern).
 *
 *   pending   -> created, waiting for the provider
 *   failed    -> last attempt failed; NOT final: the player can pay again on the same
 *                intent while the reservation window is open
 *   succeeded -> final; only the webhook sets it, never the browser
 *
 * UNIQUE(payments.reservation_id) makes the reservation id act as an idempotency key:
 * however many times checkout is called, there is one intent, so one reservation can
 * never be charged twice.
 */

export interface Checkout {
  paymentId: string;
  reservationId: string;
  amountCents: number;
  status: 'pending' | 'failed';
  expiresAt: Date;
  offerName: string;
  quantity: number;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Returns the payment intent for the player's active reservation, creating it on first
 * call. Calling it again (retry after a failed attempt, double click, page reload)
 * returns the same intent.
 */
export async function startCheckout(
  deps: { db: Db; clock: Clock },
  input: { reservationId: string; playerId: string },
): Promise<Checkout> {
  const { reservationId, playerId } = input;
  if (!UUID_RE.test(reservationId)) throw new CheckoutError('RESERVATION_NOT_FOUND');
  const now = deps.clock.now();

  // C1. Read the reservation, scoped to the player: another player's reservation is
  // indistinguishable from a missing one (no information leak).
  // No lock is needed: if the window ends right after this read, the webhook handles
  // the payment as late (see webhook.ts) - checkout never changes stock.
  const { rows } = await deps.db.query<{
    status: 'active' | 'completed' | 'expired';
    expires_at: Date;
    quantity: number;
    price_cents: number;
    offer_name: string;
  }>(
    `SELECT r.status, r.expires_at, r.quantity, o.price_cents, o.name AS offer_name
       FROM reservations r
       JOIN offers o ON o.id = r.offer_id
      WHERE r.id = $1 AND r.player_id = $2`,
    [reservationId, playerId],
  );
  const r = rows[0];
  if (!r) throw new CheckoutError('RESERVATION_NOT_FOUND');
  if (r.status === 'completed') throw new CheckoutError('ALREADY_PAID');
  if (r.status === 'expired' || r.expires_at.getTime() <= now.getTime()) {
    throw new CheckoutError('RESERVATION_EXPIRED');
  }

  // C2. Create the intent, or find the existing one.
  // ON CONFLICT (reservation_id) relies on the UNIQUE constraint: two parallel checkouts
  // for one reservation cannot create two intents. If another transaction is inserting the
  // same reservation, this one waits for it to commit and then does nothing. DO NOTHING
  // (rather than a no-op DO UPDATE) writes nothing and locks nothing on a retry.
  // The amount is fixed when the intent is created; a retry returns the stored amount, never
  // one recalculated from the offer's current price.
  type PaymentRow = { id: string; status: 'pending' | 'failed' | 'succeeded'; amount_cents: number };
  const created = await deps.db.query<PaymentRow>(
    `INSERT INTO payments (reservation_id, player_id, amount_cents, status, created_at, updated_at)
     VALUES ($1, $2, $3, 'pending', $4, $4)
     ON CONFLICT (reservation_id) DO NOTHING
     RETURNING id, status, amount_cents`,
    [reservationId, playerId, r.price_cents * r.quantity, now],
  );
  // C3. Only on retry: read the existing intent (committed by now, see C2).
  const payment =
    created.rows[0] ??
    (
      await deps.db.query<PaymentRow>('SELECT id, status, amount_cents FROM payments WHERE reservation_id = $1', [
        reservationId,
      ])
    ).rows[0];
  const p = payment!;
  if (p.status === 'succeeded') throw new CheckoutError('ALREADY_PAID');

  return {
    paymentId: p.id,
    reservationId,
    amountCents: p.amount_cents,
    status: p.status,
    expiresAt: r.expires_at,
    offerName: r.offer_name,
    quantity: r.quantity,
  };
}
