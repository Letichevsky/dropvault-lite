import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../src/clock.js';
import type { Db } from '../src/db/pool.js';
import { startCheckout } from '../src/payments/checkout.js';
import { reserve, sweepExpired } from '../src/reservations/service.js';
import { buildTestApp, WARN, type LogLine } from './helpers/app.js';
import { amountOf, signedWebhook } from './helpers/webhook.js';
import { createTestDb } from './helpers/db.js';
import { createGame, createOffer, createPlayers, offerCounters, paymentSnapshot } from './helpers/fixtures.js';

const T0 = new Date('2026-12-10T12:00:00.000Z');
const TTL = 5;

describe('payment webhook', () => {
  let clock: FakeClock;
  let db: Db;
  let app: FastifyInstance;
  let logs: LogLine[];
  let alice: string;
  let bob: string;
  let n = 0;

  beforeAll(async () => {
    db = await createTestDb(new FakeClock(T0));
    await createGame(db);
    [alice, bob] = (await createPlayers(db, 2, T0)) as [string, string];
  });

  beforeEach(async () => {
    clock = new FakeClock(T0);
    ({ app, logs } = buildTestApp(db, clock));
    await db.query('TRUNCATE orders, webhook_events, payments, reservations, offers CASCADE');
  });

  afterAll(async () => {
    await db.end();
  });

  const deps = () => ({ db, clock, reservationTtlMinutes: TTL });

  async function reserveAndCheckout(offerId: string, playerId: string, quantity: number) {
    const reservation = await reserve(deps(), { offerId, playerId, quantity });
    const checkout = await startCheckout(deps(), { reservationId: reservation.id, playerId });
    return { reservation, paymentId: checkout.paymentId };
  }

  // Signed like the real provider. The amount is what the payment intent holds.
  const deliver = (payload: unknown) => app.inject(signedWebhook(payload, { now: clock.now() }));
  const event = async (paymentId: string, status: string) =>
    deliver({ event_id: `evt_${++n}`, payment_id: paymentId, status, amount_cents: await amountOf(db, paymentId) });

  async function orderOf(paymentId: string) {
    const { rows } = await db.query<{ status: string }>('SELECT status FROM orders WHERE payment_id = $1', [paymentId]);
    return rows;
  }
  async function paymentStatus(paymentId: string) {
    const { rows } = await db.query<{ status: string }>('SELECT status FROM payments WHERE id = $1', [paymentId]);
    return rows[0]!.status;
  }

  describe('within the reservation window', () => {
    it('a failed attempt is not final: paying again on the same intent confirms the order', async () => {
      const offerId = await createOffer(db, { stock: 5, opensAt: T0, now: T0 });
      const { reservation, paymentId } = await reserveAndCheckout(offerId, alice, 2);

      expect((await event(paymentId, 'failed')).json()).toEqual({ outcome: 'payment_failed' });
      expect(await paymentStatus(paymentId)).toBe('failed');
      // Units stay held for the player after a failure.
      expect(await offerCounters(db, offerId)).toMatchObject({ reserved: 2, sold: 0 });

      // Retry returns the same intent, not a new one.
      const retry = await startCheckout(deps(), { reservationId: reservation.id, playerId: alice });
      expect(retry.paymentId).toBe(paymentId);

      clock.advanceMinutes(2);
      expect((await event(paymentId, 'succeeded')).json()).toMatchObject({ outcome: 'order_confirmed' });
      expect(await orderOf(paymentId)).toEqual([{ status: 'confirmed' }]);
      expect(await offerCounters(db, offerId)).toEqual({ stock: 5, reserved: 0, sold: 2 });
    });

    it('a failed event after success (out of order) does not undo the success', async () => {
      const offerId = await createOffer(db, { stock: 5, opensAt: T0, now: T0 });
      const { paymentId } = await reserveAndCheckout(offerId, alice, 1);
      await event(paymentId, 'succeeded');

      expect((await event(paymentId, 'failed')).json()).toEqual({ outcome: 'ignored_failure_after_success' });
      expect(await paymentStatus(paymentId)).toBe('succeeded');
      expect(await orderOf(paymentId)).toEqual([{ status: 'confirmed' }]);
    });

    it('success one second before the window ends is on time', async () => {
      const offerId = await createOffer(db, { stock: 1, opensAt: T0, now: T0 });
      const { paymentId } = await reserveAndCheckout(offerId, alice, 1);
      clock.advanceMs(TTL * 60_000 - 1_000);
      expect((await event(paymentId, 'succeeded')).json()).toMatchObject({ outcome: 'order_confirmed' });
      expect(await offerCounters(db, offerId)).toEqual({ stock: 1, reserved: 0, sold: 1 });
    });
  });

  describe('late success (reservation window already over)', () => {
    it('takes free units again and confirms the order (window ended, not yet swept)', async () => {
      const offerId = await createOffer(db, { stock: 5, opensAt: T0, now: T0 });
      const { reservation, paymentId } = await reserveAndCheckout(offerId, alice, 2);
      clock.advanceMinutes(TTL);

      expect((await event(paymentId, 'succeeded')).json()).toMatchObject({ outcome: 'order_confirmed' });
      expect(await orderOf(paymentId)).toEqual([{ status: 'confirmed' }]);
      // The expired hold was released and the units taken again: counted exactly once.
      expect(await offerCounters(db, offerId)).toEqual({ stock: 5, reserved: 0, sold: 2 });
      const { rows } = await db.query('SELECT status FROM reservations WHERE id = $1', [reservation.id]);
      expect(rows[0]).toEqual({ status: 'expired' });
    });

    it('takes free units again and confirms the order (already swept)', async () => {
      const offerId = await createOffer(db, { stock: 5, opensAt: T0, now: T0 });
      const { paymentId } = await reserveAndCheckout(offerId, alice, 2);
      clock.advanceMinutes(TTL);
      await sweepExpired(deps());
      expect(await offerCounters(db, offerId)).toMatchObject({ reserved: 0, sold: 0 });

      expect((await event(paymentId, 'succeeded')).json()).toMatchObject({ outcome: 'order_confirmed' });
      expect(await offerCounters(db, offerId)).toEqual({ stock: 5, reserved: 0, sold: 2 });
    });

    it('units resold meanwhile: order is refund_required and stock is untouched', async () => {
      const offerId = await createOffer(db, { stock: 2, opensAt: T0, now: T0 });
      const alices = await reserveAndCheckout(offerId, alice, 2);
      clock.advanceMinutes(TTL);
      // Bob takes the units Alice's expired reservation released.
      const bobs = await reserve(deps(), { offerId, playerId: bob, quantity: 2 });

      expect((await event(alices.paymentId, 'succeeded')).json()).toMatchObject({ outcome: 'refund_required' });
      expect(await orderOf(alices.paymentId)).toEqual([{ status: 'refund_required' }]);
      expect(await paymentStatus(alices.paymentId)).toBe('succeeded');
      // Bob's hold is intact, nothing was sold, nothing was created out of thin air.
      expect(await offerCounters(db, offerId)).toEqual({ stock: 2, reserved: 2, sold: 0 });
      const { rows } = await db.query('SELECT status FROM reservations WHERE id = $1', [bobs.id]);
      expect(rows[0]).toEqual({ status: 'active' });
    });
  });

  describe('a payment that stays pending forever', () => {
    it('never blocks expiry: the sweeper returns the units', async () => {
      const offerId = await createOffer(db, { stock: 3, opensAt: T0, now: T0 });
      const { paymentId } = await reserveAndCheckout(offerId, alice, 3);
      clock.advanceMinutes(TTL);

      expect(await sweepExpired(deps())).toBe(3);
      expect(await offerCounters(db, offerId)).toEqual({ stock: 3, reserved: 0, sold: 0 });
      expect(await paymentStatus(paymentId)).toBe('pending');
    });

    it('never blocks expiry: another player can reserve the units (lazy path)', async () => {
      const offerId = await createOffer(db, { stock: 3, opensAt: T0, now: T0 });
      await reserveAndCheckout(offerId, alice, 3);
      clock.advanceMinutes(TTL);

      await expect(reserve(deps(), { offerId, playerId: bob, quantity: 3 })).resolves.toMatchObject({ quantity: 3 });
      expect(await offerCounters(db, offerId)).toEqual({ stock: 3, reserved: 3, sold: 0 });
    });

    it('checkout refuses a reservation whose window is over, even with a pending intent', async () => {
      const offerId = await createOffer(db, { stock: 3, opensAt: T0, now: T0 });
      const { reservation } = await reserveAndCheckout(offerId, alice, 1);
      clock.advanceMinutes(TTL);
      await expect(startCheckout(deps(), { reservationId: reservation.id, playerId: alice })).rejects.toMatchObject({
        code: 'RESERVATION_EXPIRED',
      });
    });
  });

  describe('rejected webhooks change nothing and are logged', () => {
    let paymentId: string;

    beforeEach(async () => {
      const offerId = await createOffer(db, { stock: 5, opensAt: T0, now: T0 });
      ({ paymentId } = await reserveAndCheckout(offerId, alice, 1));
    });

    async function expectRejected(
      send: () => Promise<{ statusCode: number; json: () => unknown }>,
      status: number,
      error: string,
      logMessage: RegExp,
    ) {
      const before = await paymentSnapshot(db);
      const res = await send();
      expect(res.statusCode).toBe(status);
      expect(res.json()).toMatchObject({ error });
      expect(await paymentSnapshot(db)).toEqual(before);
      expect(logs.some((l) => l.level === WARN && logMessage.test(l.msg))).toBe(true);
    }

    it('an unknown status', async () => {
      await expectRejected(
        () => deliver({ event_id: 'evt_x', payment_id: paymentId, status: 'refunded', amount_cents: 999 }),
        400,
        'INVALID_WEBHOOK',
        /invalid body/,
      );
    });

    it('missing fields, a malformed payment id or event id', async () => {
      for (const payload of [
        { payment_id: paymentId, status: 'succeeded' },
        { event_id: 'evt_x', status: 'succeeded' },
        { event_id: 'evt_x', payment_id: 'not-a-uuid', status: 'succeeded', amount_cents: 999 },
        { event_id: 'evt x; DROP TABLE orders', payment_id: paymentId, status: 'succeeded', amount_cents: 999 },
        { event_id: 'evt_x', payment_id: paymentId, status: 'succeeded', amount_cents: '999' },
        { event_id: 'evt_x', payment_id: paymentId, status: 'succeeded' },
        [],
      ]) {
        await expectRejected(() => deliver(payload), 400, 'INVALID_WEBHOOK', /invalid body/);
      }
    });

    it('an unknown payment id', async () => {
      await expectRejected(
        () =>
          deliver({
            event_id: 'evt_x',
            payment_id: '00000000-0000-4000-8000-000000000000',
            status: 'succeeded',
            amount_cents: 999,
          }),
        404,
        'UNKNOWN_PAYMENT',
        /unknown payment/,
      );
    });

    it('a body that is not valid JSON', async () => {
      await expectRejected(
        // Correctly signed, but the signed bytes are not JSON.
        () => app.inject(signedWebhook(null, { now: clock.now(), raw: '{"event_id": "evt_x", ' })),
        400,
        'MALFORMED_BODY',
        /not valid JSON/,
      );
    });

    it('a body that is not JSON at all', async () => {
      await expectRejected(
        () =>
          app.inject({
            method: 'POST',
            url: '/api/webhooks/payments',
            headers: { 'content-type': 'text/plain' },
            payload: 'event_id=evt_x',
          }),
        415,
        'MALFORMED_BODY',
        /malformed body/,
      );
    });

    it('an event id already used for another payment', async () => {
      const otherOffer = await createOffer(db, { stock: 5, opensAt: T0, now: T0 });
      const other = await reserveAndCheckout(otherOffer, bob, 1);
      await deliver({ event_id: 'evt_shared', payment_id: other.paymentId, status: 'failed', amount_cents: 999 });

      await expectRejected(
        () => deliver({ event_id: 'evt_shared', payment_id: paymentId, status: 'succeeded', amount_cents: 999 }),
        409,
        'EVENT_ID_CONFLICT',
        /reused for another payment/,
      );
    });
  });
});
