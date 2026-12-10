import type { Clock } from '../clock.js';
import type { Db } from '../db/pool.js';
import { withTransaction } from '../db/tx.js';
import { MAX_UNITS_PER_PLAYER, unitsOfPlayer } from '../inventory/limits.js';
import { convertReservedToSold, lockOffer, releaseExpired, takeUnits } from '../inventory/stock.js';

/*
 * Payment webhook: the only thing that confirms a purchase.
 *
 * Idempotency, two independent layers:
 *   1. webhook_events.event_id is the primary key. The event is recorded in the same
 *      transaction that applies it, so "recorded" and "applied" commit together: a
 *      redelivered event finds its id and changes nothing.
 *   2. The payment state machine: succeeded is final, and orders has UNIQUE(payment_id)
 *      and UNIQUE(reservation_id). Even a second, different event saying "succeeded" for
 *      the same payment cannot create a second order.
 *
 * Late success (reservation window already over): the units of that reservation have
 * gone back to stock. The handler tries to take them again with the same conditional
 * UPDATE that reserve uses (takeUnits). Free stock -> order confirmed. Units resold ->
 * order refund_required: the player paid, gets no units, and is owed a refund. Stock is
 * never created out of thin air. The per-player limit applies the same way: if the player
 * has meanwhile reserved or bought units of this offer again and these units would take
 * them over the limit, the order is refund_required too.
 *
 * Lock order: event id (unique key) -> offer row -> payment and reservation rows. It is
 * compatible with reserve and the sweeper (offer -> reservations), so no deadlocks.
 */

export type WebhookPaymentStatus = 'succeeded' | 'failed';

export interface PaymentWebhookEvent {
  eventId: string;
  paymentId: string;
  status: WebhookPaymentStatus;
  /** Amount the provider actually charged (or tried to). Must equal payments.amount_cents. */
  amountCents: number;
}

export type WebhookOutcome =
  | 'order_confirmed'
  | 'refund_required'
  | 'payment_failed'
  | 'duplicate_event'
  | 'already_succeeded'
  | 'ignored_failure_after_success';

export interface WebhookResult {
  outcome: WebhookOutcome;
  orderId?: string;
}

/** An event id we already processed arrives for a different payment. Nothing is written. */
export class EventIdConflictError extends Error {
  constructor(readonly eventId: string) {
    super(`Event ${eventId} was already received for a different payment`);
    this.name = 'EventIdConflictError';
  }
}

/** The provider charged a different amount than the intent's. Nothing is written. */
export class AmountMismatchError extends Error {
  constructor(
    readonly paymentId: string,
    readonly expectedCents: number,
    readonly receivedCents: number,
  ) {
    super(`Payment ${paymentId}: expected ${expectedCents} cents, provider reported ${receivedCents}`);
    this.name = 'AmountMismatchError';
  }
}

/** The webhook names a payment we never created. Nothing is written. */
export class UnknownPaymentError extends Error {
  constructor(readonly paymentId: string) {
    super(`Unknown payment ${paymentId}`);
    this.name = 'UnknownPaymentError';
  }
}

export async function handlePaymentWebhook(
  deps: { db: Db; clock: Clock },
  event: PaymentWebhookEvent,
  payload: unknown,
): Promise<WebhookResult> {
  const now = deps.clock.now();

  return withTransaction(deps.db, async (tx) => {
    // W1. Which offer does this payment belong to, and what is its amount? Both are
    // immutable, so no lock is needed. Unknown payment or wrong amount -> reject before
    // writing anything (the transaction is rolled back, the event is not recorded).
    const target = await tx.query<{ offer_id: string; amount_cents: number }>(
      `SELECT r.offer_id, p.amount_cents
         FROM payments p JOIN reservations r ON r.id = p.reservation_id
        WHERE p.id = $1`,
      [event.paymentId],
    );
    const t = target.rows[0];
    if (!t) throw new UnknownPaymentError(event.paymentId);
    const offerId = t.offer_id;
    // The amount comes from the provider's signed webhook. A mismatch means the amount was
    // tampered with before payment (or a provider bug): never confirm an order for it.
    if (event.amountCents !== t.amount_cents) {
      throw new AmountMismatchError(event.paymentId, t.amount_cents, event.amountCents);
    }

    // W2. De-duplicate by event id. ON CONFLICT DO NOTHING on the primary key: if the same
    // event is being processed in parallel, this waits for that transaction; once it has
    // committed, nothing is inserted and we stop. Done before the offer lock, so a storm of
    // redeliveries never queues on the hot offer row.
    const recorded = await tx.query(
      `INSERT INTO webhook_events (event_id, payment_id, type, payload, received_at)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (event_id) DO NOTHING`,
      [event.eventId, event.paymentId, `payment.${event.status}`, JSON.stringify(payload), now],
    );
    if (recorded.rowCount === 0) {
      // Only on a duplicate: a reused event id for another payment is a provider bug and
      // must be surfaced, not silently swallowed as "already processed".
      const first = await tx.query<{ payment_id: string }>('SELECT payment_id FROM webhook_events WHERE event_id = $1', [
        event.eventId,
      ]);
      if (first.rows[0]?.payment_id !== event.paymentId) throw new EventIdConflictError(event.eventId);
      return { outcome: 'duplicate_event' };
    }

    // W3. Lock the offer (same protocol as reserve and the sweeper).
    await lockOffer(tx, offerId);

    // W4. Lock the payment and its reservation together; read their current state.
    const state = await tx.query<{
      payment_status: 'pending' | 'failed' | 'succeeded';
      amount_cents: number;
      player_id: string;
      reservation_id: string;
      reservation_status: 'active' | 'completed' | 'expired';
      expires_at: Date;
      quantity: number;
    }>(
      `SELECT p.status AS payment_status, p.amount_cents, p.player_id,
              r.id AS reservation_id, r.status AS reservation_status, r.expires_at, r.quantity
         FROM payments p
         JOIN reservations r ON r.id = p.reservation_id
        WHERE p.id = $1
        FOR UPDATE`,
      [event.paymentId],
    );
    const s = state.rows[0]!;

    if (event.status === 'failed') {
      // A failed attempt after success (out-of-order delivery) must not undo the success.
      if (s.payment_status === 'succeeded') return { outcome: 'ignored_failure_after_success' };
      // Not final: the reservation keeps its units until its window ends, and the player
      // can pay again on the same intent.
      await tx.query(`UPDATE payments SET status = 'failed', updated_at = $2 WHERE id = $1`, [event.paymentId, now]);
      return { outcome: 'payment_failed' };
    }

    // status === 'succeeded'
    // A different event id for an already succeeded payment: nothing more to do.
    if (s.payment_status === 'succeeded') return { outcome: 'already_succeeded' };

    // W5. If the window has ended, release it now (its units return to stock first), so
    // the decision below never counts this reservation's units twice.
    await releaseExpired(tx, offerId, now);
    const stillHeld = s.reservation_status === 'active' && now.getTime() < s.expires_at.getTime();

    let orderStatus: 'confirmed' | 'refund_required';
    if (stillHeld) {
      // W6a. Paid in time: close the reservation and move its held units to sold.
      await tx.query(`UPDATE reservations SET status = 'completed', closed_at = $2 WHERE id = $1`, [
        s.reservation_id,
        now,
      ]);
      await convertReservedToSold(tx, offerId, s.quantity);
      orderStatus = 'confirmed';
    } else if (
      // W6b. Paid late: the units are taken again only within the per-player limit (this
      // reservation no longer counts, it was released above) and only if still free.
      (await unitsOfPlayer(tx, offerId, s.player_id)) + s.quantity <= MAX_UNITS_PER_PLAYER &&
      (await takeUnits(tx, offerId, s.quantity, now))
    ) {
      // Taken with the same conditional UPDATE as a reservation, then moved to sold
      // exactly like an on-time payment.
      await convertReservedToSold(tx, offerId, s.quantity);
      orderStatus = 'confirmed';
    } else {
      // W6c. Paid late, and the units were resold or the player is at the limit: no stock
      // changes, refund owed.
      orderStatus = 'refund_required';
    }

    await tx.query(`UPDATE payments SET status = 'succeeded', updated_at = $2 WHERE id = $1`, [event.paymentId, now]);

    // W7. The order. UNIQUE(payment_id) and UNIQUE(reservation_id) are the last line of
    // defense against a second order; the payment status check above already prevents it.
    const order = await tx.query<{ id: string }>(
      `INSERT INTO orders (player_id, offer_id, reservation_id, payment_id, quantity, amount_cents, status, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id`,
      [s.player_id, offerId, s.reservation_id, event.paymentId, s.quantity, s.amount_cents, orderStatus, now],
    );
    return {
      outcome: orderStatus === 'confirmed' ? 'order_confirmed' : 'refund_required',
      orderId: order.rows[0]!.id,
    };
  });
}
