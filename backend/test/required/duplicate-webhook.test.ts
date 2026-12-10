/**
 * Required test (brief, section 3): "Duplicate webhook", second half.
 * A webhook delivered twice gives one order. Goes through the real HTTP route.
 */
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../src/clock.js';
import type { Db } from '../../src/db/pool.js';
import { startCheckout } from '../../src/payments/checkout.js';
import { reserve } from '../../src/reservations/service.js';
import { buildTestApp } from '../helpers/app.js';
import { signedWebhook } from '../helpers/webhook.js';
import { createTestDb } from '../helpers/db.js';
import { createGame, createOffer, createPlayers, offerCounters } from '../helpers/fixtures.js';

const T0 = new Date('2026-12-10T12:00:00.000Z');

describe('required: a webhook delivered twice gives one order', () => {
  const clock = new FakeClock(T0);
  let db: Db;
  let app: FastifyInstance;
  let player: string;
  let offerId: string;
  let paymentId: string;

  beforeAll(async () => {
    db = await createTestDb(clock);
    await createGame(db);
    [player] = (await createPlayers(db, 1, T0)) as [string];
    app = buildTestApp(db, clock).app;
  });

  beforeEach(async () => {
    await db.query('TRUNCATE orders, webhook_events, payments, reservations, offers CASCADE');
    offerId = await createOffer(db, { stock: 10, opensAt: T0, now: T0 });
    const reservation = await reserve({ db, clock, reservationTtlMinutes: 5 }, { offerId, playerId: player, quantity: 2 });
    paymentId = (await startCheckout({ db, clock }, { reservationId: reservation.id, playerId: player })).paymentId;
  });

  afterAll(async () => {
    await app.close();
    await db.end();
  });

  // Signed like the real provider; 2 units at 999 cents.
  const deliver = (eventId: string, status = 'succeeded') =>
    app.inject(
      signedWebhook({ event_id: eventId, payment_id: paymentId, status, amount_cents: 1998 }, { now: clock.now() }),
    );

  async function orders() {
    const { rows } = await db.query<{ status: string; quantity: number }>(
      'SELECT status, quantity FROM orders WHERE payment_id = $1',
      [paymentId],
    );
    return rows;
  }

  it('the same event delivered twice: one order, stock moved once', async () => {
    const first = await deliver('evt_1');
    expect(first.statusCode).toBe(200);
    expect(first.json()).toMatchObject({ outcome: 'order_confirmed' });

    const second = await deliver('evt_1');
    expect(second.statusCode).toBe(200); // 200 so the provider stops redelivering
    expect(second.json()).toEqual({ outcome: 'duplicate_event' });

    expect(await orders()).toEqual([{ status: 'confirmed', quantity: 2 }]);
    expect(await offerCounters(db, offerId)).toEqual({ stock: 10, reserved: 0, sold: 2 });
  });

  it('the same event delivered 10 times in parallel: still one order', async () => {
    const responses = await Promise.all(Array.from({ length: 10 }, () => deliver('evt_parallel')));
    const outcomes = responses.map((r) => (r.json() as { outcome: string }).outcome).sort();
    expect(responses.every((r) => r.statusCode === 200)).toBe(true);
    expect(outcomes.filter((o) => o === 'order_confirmed')).toHaveLength(1);
    expect(outcomes.filter((o) => o === 'duplicate_event')).toHaveLength(9);

    expect(await orders()).toHaveLength(1);
    expect(await offerCounters(db, offerId)).toEqual({ stock: 10, reserved: 0, sold: 2 });
  });

  it('two different events both saying succeeded: still one order', async () => {
    expect((await deliver('evt_a')).json()).toMatchObject({ outcome: 'order_confirmed' });
    expect((await deliver('evt_b')).json()).toEqual({ outcome: 'already_succeeded' });

    expect(await orders()).toHaveLength(1);
    expect(await offerCounters(db, offerId)).toEqual({ stock: 10, reserved: 0, sold: 2 });
  });
});
