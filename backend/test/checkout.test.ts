import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../src/clock.js';
import type { Db } from '../src/db/pool.js';
import { startCheckout } from '../src/payments/checkout.js';
import { reserve } from '../src/reservations/service.js';
import { createTestDb } from './helpers/db.js';
import { createGame, createOffer, createPlayers } from './helpers/fixtures.js';

const T0 = new Date('2026-12-10T12:00:00.000Z');

describe('checkout', () => {
  const clock = new FakeClock(T0);
  let db: Db;
  let alice: string;
  let bob: string;
  let reservationId: string;

  beforeAll(async () => {
    db = await createTestDb(clock);
    await createGame(db);
    [alice, bob] = (await createPlayers(db, 2, T0)) as [string, string];
  });

  beforeEach(async () => {
    await db.query('TRUNCATE orders, webhook_events, payments, reservations, offers CASCADE');
    const offerId = await createOffer(db, { stock: 5, opensAt: T0, now: T0 });
    reservationId = (await reserve({ db, clock, reservationTtlMinutes: 5 }, { offerId, playerId: alice, quantity: 3 }))
      .id;
  });

  afterAll(async () => {
    await db.end();
  });

  it('creates one pending intent for price x quantity', async () => {
    const c = await startCheckout({ db, clock }, { reservationId, playerId: alice });
    expect(c).toMatchObject({ reservationId, amountCents: 999 * 3, status: 'pending', quantity: 3 });
  });

  it('10 parallel checkouts for one reservation create exactly one intent', async () => {
    const results = await Promise.all(
      Array.from({ length: 10 }, () => startCheckout({ db, clock }, { reservationId, playerId: alice })),
    );
    expect(new Set(results.map((r) => r.paymentId)).size).toBe(1);
    const { rows } = await db.query('SELECT count(*)::int AS n FROM payments WHERE reservation_id = $1', [reservationId]);
    expect(rows[0]).toEqual({ n: 1 });
  });

  it("does not reveal another player's reservation", async () => {
    await expect(startCheckout({ db, clock }, { reservationId, playerId: bob })).rejects.toMatchObject({
      code: 'RESERVATION_NOT_FOUND',
    });
    await expect(startCheckout({ db, clock }, { reservationId: randomUUID(), playerId: alice })).rejects.toMatchObject({
      code: 'RESERVATION_NOT_FOUND',
    });
    await expect(startCheckout({ db, clock }, { reservationId: 'nope', playerId: alice })).rejects.toMatchObject({
      code: 'RESERVATION_NOT_FOUND',
    });
  });

  it('refuses to start paying once the payment has succeeded', async () => {
    const c = await startCheckout({ db, clock }, { reservationId, playerId: alice });
    await db.query(`UPDATE payments SET status = 'succeeded' WHERE id = $1`, [c.paymentId]);
    await expect(startCheckout({ db, clock }, { reservationId, playerId: alice })).rejects.toMatchObject({
      code: 'ALREADY_PAID',
    });
  });
});
