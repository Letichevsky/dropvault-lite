import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeClock } from '../src/clock.js';
import type { Db } from '../src/db/pool.js';
import { startCheckout } from '../src/payments/checkout.js';
import { handlePaymentWebhook } from '../src/payments/webhook.js';
import { reserve } from '../src/reservations/service.js';
import { buildTestApp, sessionCookie } from './helpers/app.js';
import { createTestDb } from './helpers/db.js';
import { createGame, createOffer, createPlayers, createSessions, offerCounters } from './helpers/fixtures.js';

const T0 = new Date('2026-12-10T12:00:00.000Z');
const TTL = 5;

/** Units of the offer the player owns through confirmed orders. */
async function owned(db: Db, offerId: string, playerId: string): Promise<number> {
  const { rows } = await db.query<{ n: number }>(
    `SELECT COALESCE(sum(quantity), 0)::int AS n FROM orders WHERE offer_id = $1 AND player_id = $2 AND status = 'confirmed'`,
    [offerId, playerId],
  );
  return rows[0]!.n;
}

describe('per-player limit: at most 3 units of one offer, held plus owned', () => {
  let db: Db;
  let players: string[];
  let n = 0;

  beforeAll(async () => {
    db = await createTestDb(new FakeClock(T0));
    await createGame(db);
    players = await createPlayers(db, 30, T0, 'limit');
  });
  afterAll(async () => {
    await db.end();
  });

  const nextPlayer = () => players[n++]!;
  const deps = (clock: FakeClock) => ({ db, clock, reservationTtlMinutes: TTL });

  /** Reserve and pay on time: a confirmed order of `quantity` units. */
  async function buy(clock: FakeClock, offerId: string, playerId: string, quantity: number) {
    const r = await reserve(deps(clock), { offerId, playerId, quantity });
    const p = await startCheckout({ db, clock }, { reservationId: r.id, playerId });
    const result = await handlePaymentWebhook(
      { db, clock },
      { eventId: `e-${r.id}`, paymentId: p.paymentId, status: 'succeeded', amountCents: p.amountCents },
      {},
    );
    expect(result.outcome).toBe('order_confirmed');
  }

  it('counts confirmed orders: 2 owned leaves 1, then none', async () => {
    const clock = new FakeClock(T0);
    const offerId = await createOffer(db, { stock: 50, opensAt: T0, now: T0 });
    const me = nextPlayer();
    await buy(clock, offerId, me, 2);

    await expect(reserve(deps(clock), { offerId, playerId: me, quantity: 2 })).rejects.toMatchObject({
      code: 'LIMIT_REACHED',
      remaining: 1,
    });
    await buy(clock, offerId, me, 1);
    await expect(reserve(deps(clock), { offerId, playerId: me, quantity: 1 })).rejects.toMatchObject({
      code: 'LIMIT_REACHED',
      remaining: 0,
    });
    // Nothing was held by the refused attempts; the limit is per offer.
    expect(await offerCounters(db, offerId)).toMatchObject({ reserved: 0, sold: 3 });
    const other = await createOffer(db, { stock: 50, opensAt: T0, now: T0 });
    await expect(reserve(deps(clock), { offerId: other, playerId: me, quantity: 3 })).resolves.toMatchObject({ quantity: 3 });
  });

  it('is checked before stock: at the limit the answer is LIMIT_REACHED even when sold out', async () => {
    const clock = new FakeClock(T0);
    const offerId = await createOffer(db, { stock: 3, opensAt: T0, now: T0 });
    const me = nextPlayer();
    await buy(clock, offerId, me, 3);
    await expect(reserve(deps(clock), { offerId, playerId: me, quantity: 1 })).rejects.toMatchObject({
      code: 'LIMIT_REACHED',
      remaining: 0,
    });
  });

  it('a refund_required order does not count: the player got no units', async () => {
    const clock = new FakeClock(T0);
    const offerId = await createOffer(db, { stock: 50, opensAt: T0, now: T0 });
    const me = nextPlayer();
    await buy(clock, offerId, me, 3);
    await db.query(`UPDATE orders SET status = 'refund_required' WHERE offer_id = $1 AND player_id = $2`, [offerId, me]);
    await expect(reserve(deps(clock), { offerId, playerId: me, quantity: 3 })).resolves.toMatchObject({ quantity: 3 });
  });

  it('parallel requests: 4 players who own 2 units each send 10 reserves of 2 at once; none passes', async () => {
    const clock = new FakeClock(T0);
    const offerId = await createOffer(db, { stock: 1000, opensAt: T0, now: T0 });
    const buyers = Array.from({ length: 4 }, nextPlayer);
    for (const b of buyers) await buy(clock, offerId, b, 2);

    const attempts = buyers.flatMap((playerId) =>
      Array.from({ length: 10 }, () => reserve(deps(clock), { offerId, playerId, quantity: 2 })),
    );
    const results = await Promise.allSettled(attempts);
    expect(results.every((r) => r.status === 'rejected' && r.reason.code === 'LIMIT_REACHED')).toBe(true);
    expect(await offerCounters(db, offerId)).toMatchObject({ reserved: 0, sold: 8 });
  });

  it('parallel requests: owning 1, ten parallel reserves of 2 give exactly one hold (total 3)', async () => {
    const clock = new FakeClock(T0);
    const offerId = await createOffer(db, { stock: 1000, opensAt: T0, now: T0 });
    const me = nextPlayer();
    await buy(clock, offerId, me, 1);
    const results = await Promise.allSettled(
      Array.from({ length: 10 }, () => reserve(deps(clock), { offerId, playerId: me, quantity: 2 })),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await offerCounters(db, offerId)).toMatchObject({ reserved: 2, sold: 1 });
  });

  /**
   * The limit's real race: two payments of the same player whose windows both ended arrive
   * at the same time. Each alone fits (2 <= 3), together they do not (4 > 3). Under the offer
   * lock exactly one is confirmed and the other is refund_required. Run for many players at
   * once, all webhooks in parallel, so an unlocked check would be caught.
   */
  it('parallel late webhooks: two late payments of 2 units each, never more than 3 owned', async () => {
    const clock = new FakeClock(T0);
    const offerId = await createOffer(db, { stock: 1000, opensAt: T0, now: T0 });
    const buyers = Array.from({ length: 8 }, nextPlayer);
    const pending: Array<{ playerId: string; paymentId: string; amountCents: number }> = [];

    for (let round = 0; round < 2; round++) {
      for (const playerId of buyers) {
        const r = await reserve(deps(clock), { offerId, playerId, quantity: 2 });
        const p = await startCheckout({ db, clock }, { reservationId: r.id, playerId });
        pending.push({ playerId, paymentId: p.paymentId, amountCents: p.amountCents });
      }
      // Both windows end without a payment (round 0's are released by round 1's reserves).
      clock.advanceMs((TTL + 1) * 60_000);
    }

    const outcomes = await Promise.all(
      pending.map((p, i) =>
        handlePaymentWebhook(
          { db, clock },
          { eventId: `late-${i}`, paymentId: p.paymentId, status: 'succeeded', amountCents: p.amountCents },
          {},
        ),
      ),
    );
    for (const playerId of buyers) expect(await owned(db, offerId, playerId)).toBe(2);
    expect(outcomes.filter((o) => o.outcome === 'order_confirmed')).toHaveLength(8);
    expect(outcomes.filter((o) => o.outcome === 'refund_required')).toHaveLength(8);
    expect(await offerCounters(db, offerId)).toMatchObject({ reserved: 0, sold: 16 });
  });

  it('a late payment that would exceed the limit, with stock free, is refund_required', async () => {
    const clock = new FakeClock(T0);
    const offerId = await createOffer(db, { stock: 50, opensAt: T0, now: T0 });
    const me = nextPlayer();
    const late = await reserve(deps(clock), { offerId, playerId: me, quantity: 2 });
    const p = await startCheckout({ db, clock }, { reservationId: late.id, playerId: me });
    clock.advanceMs((TTL + 1) * 60_000);
    await buy(clock, offerId, me, 2); // a new reservation, paid on time
    const result = await handlePaymentWebhook(
      { db, clock },
      { eventId: 'late-over-limit', paymentId: p.paymentId, status: 'succeeded', amountCents: p.amountCents },
      {},
    );
    expect(result.outcome).toBe('refund_required');
    expect(await owned(db, offerId, me)).toBe(2);
    expect(await offerCounters(db, offerId)).toMatchObject({ reserved: 0, sold: 2 });
  });
});

describe('GET /api/me/reservations', () => {
  const clock = new FakeClock(T0);
  let db: Db;
  let app: FastifyInstance;
  let alice: string;
  let bob: string;
  let aliceCookie: { cookie: string };

  beforeAll(async () => {
    db = await createTestDb(clock);
    await createGame(db);
    [alice, bob] = (await createPlayers(db, 2, T0, 'mine')) as [string, string];
    const [a] = (await createSessions(db, [alice], T0)) as [string];
    aliceCookie = sessionCookie(a);
    app = buildTestApp(db, clock).app;
  });
  afterAll(async () => {
    await db.end();
  });

  it('lists only my active reservations, soonest to end first, and units I own per offer', async () => {
    const deps = (c: FakeClock) => ({ db, clock: c, reservationTtlMinutes: TTL });
    const early = new FakeClock(T0);
    const offerA = await createOffer(db, { stock: 10, opensAt: T0, now: T0, name: 'Offer A' });
    const offerB = await createOffer(db, { stock: 10, opensAt: T0, now: T0, name: 'Offer B' });
    const offerC = await createOffer(db, { stock: 10, opensAt: T0, now: T0, name: 'Offer C' });

    // An already-ended one (not swept yet) on C, a paid one on B, an active one on A.
    await reserve(deps(early), { offerId: offerC, playerId: alice, quantity: 1 });
    clock.advanceMs((TTL + 1) * 60_000);
    const paid = await reserve(deps(clock), { offerId: offerB, playerId: alice, quantity: 2 });
    const pay = await startCheckout({ db, clock }, { reservationId: paid.id, playerId: alice });
    await handlePaymentWebhook(
      { db, clock },
      { eventId: 'mine-paid', paymentId: pay.paymentId, status: 'succeeded', amountCents: pay.amountCents },
      {},
    );
    const active = await reserve(deps(clock), { offerId: offerA, playerId: alice, quantity: 3 });
    await reserve(deps(clock), { offerId: offerA, playerId: bob, quantity: 1 }); // not mine

    const res = await app.inject({ method: 'GET', url: '/api/me/reservations', headers: aliceCookie });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      reservations: [
        {
          id: active.id,
          offerId: offerA,
          offerName: 'Offer A',
          category: 'currency_pack',
          imageUrl: null,
          gameName: 'Test Game',
          quantity: 3,
          amountCents: 2997,
          coins: 100,
          expiresAt: active.expiresAt.toISOString(),
        },
      ],
      ownedUnits: [{ offerId: offerB, units: 2 }],
      maxUnitsPerOffer: 3,
      serverTime: clock.now().toISOString(),
    });
  });

  it('needs a session', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/me/reservations' })).statusCode).toBe(401);
  });

  it('a reserve over the limit answers 409 LIMIT_REACHED with what is left', async () => {
    const offerId = await createOffer(db, { stock: 10, opensAt: T0, now: T0 });
    const r = await reserve({ db, clock, reservationTtlMinutes: TTL }, { offerId, playerId: alice, quantity: 2 });
    const pay = await startCheckout({ db, clock }, { reservationId: r.id, playerId: alice });
    await handlePaymentWebhook(
      { db, clock },
      { eventId: 'http-limit', paymentId: pay.paymentId, status: 'succeeded', amountCents: pay.amountCents },
      {},
    );
    const res = await app.inject({
      method: 'POST',
      url: `/api/offers/${offerId}/reservations`,
      headers: aliceCookie,
      payload: { quantity: 2 },
    });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: 'LIMIT_REACHED', remaining: 1 });
  });
});
