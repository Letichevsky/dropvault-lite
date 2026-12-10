import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../src/clock.js';
import type { Db } from '../src/db/pool.js';
import { buildTestApp } from './helpers/app.js';
import { amountOf, signedWebhook } from './helpers/webhook.js';
import { createTestDb } from './helpers/db.js';
import { createGame, createOffer, createPlayerWithPassword, createSessions, offerCounters } from './helpers/fixtures.js';

const T0 = new Date('2026-12-10T12:00:00.000Z');

describe('store routes', () => {
  let clock: FakeClock;
  let db: Db;
  let app: FastifyInstance;
  let alice: string;
  let bob: string;
  let aliceToken: string;
  let bobToken: string;

  beforeAll(async () => {
    db = await createTestDb(new FakeClock(T0));
    await createGame(db);
    alice = await createPlayerWithPassword(db, 'alice', 'alice-pass', T0);
    bob = await createPlayerWithPassword(db, 'bob', 'bob-pass', T0);
  });

  beforeEach(async () => {
    clock = new FakeClock(T0);
    app = buildTestApp(db, clock, { ASSETS_BASE_URL: 'https://cdn.example.com' }).app;
    await db.query('TRUNCATE orders, webhook_events, payments, reservations, offers, sessions CASCADE');
    [aliceToken, bobToken] = (await createSessions(db, [alice, bob], T0)) as [string, string];
  });

  afterAll(async () => {
    await db.end();
  });

  const as = (token: string) => ({ cookies: { dv_session: token } });
  const reserve = (token: string, offerId: string, quantity: unknown) =>
    app.inject({ method: 'POST', url: `/api/offers/${offerId}/reservations`, payload: { quantity }, ...as(token) });
  const checkout = (token: string, reservationId: string) =>
    app.inject({ method: 'POST', url: `/api/reservations/${reservationId}/checkout`, ...as(token) });
  const webhook = async (eventId: string, paymentId: string, status = 'succeeded') =>
    app.inject(
      signedWebhook(
        { event_id: eventId, payment_id: paymentId, status, amount_cents: await amountOf(db, paymentId) },
        { now: clock.now() },
      ),
    );

  it('every player route requires a session', async () => {
    const id = '00000000-0000-4000-8000-000000000000';
    for (const [method, url] of [
      ['POST', `/api/offers/${id}/reservations`],
      ['GET', `/api/reservations/${id}`],
      ['POST', `/api/reservations/${id}/checkout`],
      ['GET', `/api/payments/${id}`],
      ['GET', '/api/me/purchases'],
    ] as const) {
      const res = await app.inject({ method, url, payload: method === 'POST' ? {} : undefined });
      expect(res.statusCode, `${method} ${url}`).toBe(401);
    }
  });

  it('reserve maps business outcomes to HTTP statuses', async () => {
    const offerId = await createOffer(db, { stock: 2, opensAt: T0, now: T0 });
    const later = await createOffer(db, { stock: 2, opensAt: new Date(T0.getTime() + 60_000), now: T0 });

    const ok = await reserve(aliceToken, offerId, 2);
    expect(ok.statusCode).toBe(201);
    expect(ok.json()).toMatchObject({
      reservation: { offerId, quantity: 2, status: 'active', expiresAt: '2026-12-10T12:05:00.000Z' },
      serverTime: '2026-12-10T12:00:00.000Z',
    });

    const reservationId = ok.json().reservation.id as string;
    // Points the client to the reservation it already holds.
    expect((await reserve(aliceToken, offerId, 1)).json()).toEqual({ error: 'ALREADY_RESERVED', reservationId });
    expect((await reserve(bobToken, offerId, 1)).statusCode).toBe(409); // SOLD_OUT
    expect((await reserve(bobToken, later, 1)).json()).toEqual({ error: 'NOT_OPEN' });
    expect((await reserve(bobToken, later, 4)).json()).toEqual({ error: 'INVALID_QUANTITY' });
    expect((await reserve(bobToken, later, '2')).statusCode).toBe(400);
    expect((await reserve(bobToken, '00000000-0000-4000-8000-000000000000', 1)).statusCode).toBe(404);
    expect((await reserve(bobToken, 'not-a-uuid', 1)).statusCode).toBe(404);
  });

  it('checkout returns the provider pay URL and the same intent on retry', async () => {
    const offerId = await createOffer(db, { stock: 5, opensAt: T0, now: T0, name: 'BMW M3 E46' });
    const reservationId = (await reserve(aliceToken, offerId, 2)).json().reservation.id as string;

    const first = await checkout(aliceToken, reservationId);
    expect(first.statusCode).toBe(200);
    const body = first.json() as { paymentId: string; payUrl: string; amountCents: number };
    expect(body.amountCents).toBe(999 * 2);

    const url = new URL(body.payUrl);
    expect(url.origin + url.pathname).toBe(`http://localhost:4000/pay/${body.paymentId}`);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      amount_cents: '1998',
      description: 'BMW M3 E46 x2',
      return_url: 'http://localhost:8080/checkout/return',
      expires: String(T0.getTime() / 1000 + 3600),
      sig: expect.stringMatching(/^[0-9a-f]{64}$/), // verified in payment-security.test.ts
    });

    expect((await checkout(aliceToken, reservationId)).json().paymentId).toBe(body.paymentId);
  });

  it("a player cannot see or use another player's reservation or payment", async () => {
    const offerId = await createOffer(db, { stock: 5, opensAt: T0, now: T0 });
    const reservationId = (await reserve(aliceToken, offerId, 1)).json().reservation.id as string;
    const paymentId = (await checkout(aliceToken, reservationId)).json().paymentId as string;

    expect((await app.inject({ method: 'GET', url: `/api/reservations/${reservationId}`, ...as(bobToken) })).statusCode).toBe(404);
    expect((await checkout(bobToken, reservationId)).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: `/api/payments/${paymentId}`, ...as(bobToken) })).statusCode).toBe(404);
    // The owner can.
    expect((await app.inject({ method: 'GET', url: `/api/payments/${paymentId}`, ...as(aliceToken) })).statusCode).toBe(200);
  });

  it('reports a reservation whose window ended as expired, before any sweeper run', async () => {
    const offerId = await createOffer(db, { stock: 5, opensAt: T0, now: T0 });
    const reservationId = (await reserve(aliceToken, offerId, 1)).json().reservation.id as string;
    clock.advanceMinutes(5);
    const res = await app.inject({ method: 'GET', url: `/api/reservations/${reservationId}`, ...as(aliceToken) });
    expect(res.json().reservation.status).toBe('expired');
  });

  it('a reservation paid after its window shows the order it led to: confirmed, or refund owed', async () => {
    const view = async (id: string) =>
      (await app.inject({ method: 'GET', url: `/api/reservations/${id}`, ...as(aliceToken) })).json().reservation;

    // Units still free when the late payment arrives: confirmed, reservation stays expired.
    const free = await createOffer(db, { stock: 5, opensAt: T0, now: T0 });
    const late = (await reserve(aliceToken, free, 1)).json().reservation.id as string;
    const latePay = (await checkout(aliceToken, late)).json().paymentId as string;
    expect(await view(late)).toMatchObject({ status: 'active', order: null });
    clock.advanceMinutes(6);
    expect((await webhook('evt_late_free', latePay)).statusCode).toBe(200);
    expect(await view(late)).toMatchObject({ status: 'expired', payment: { status: 'succeeded' }, order: { status: 'confirmed' } });

    // The only unit resold in the meantime: refund owed.
    const one = await createOffer(db, { stock: 1, opensAt: clock.now(), now: clock.now() });
    const lost = (await reserve(aliceToken, one, 1)).json().reservation.id as string;
    const lostPay = (await checkout(aliceToken, lost)).json().paymentId as string;
    clock.advanceMinutes(6);
    expect((await reserve(bobToken, one, 1)).statusCode).toBe(201);
    expect((await webhook('evt_late_resold', lostPay)).statusCode).toBe(200);
    expect(await view(lost)).toMatchObject({ status: 'expired', order: { status: 'refund_required' } });
  });

  it('full flow over HTTP: reserve, checkout, webhook; the redirect is not needed to confirm', async () => {
    const offerId = await createOffer(db, { stock: 5, opensAt: T0, now: T0 });
    const reservationId = (await reserve(aliceToken, offerId, 3)).json().reservation.id as string;
    const paymentId = (await checkout(aliceToken, reservationId)).json().paymentId as string;

    const pending = await app.inject({ method: 'GET', url: `/api/payments/${paymentId}`, ...as(aliceToken) });
    expect(pending.json()).toMatchObject({ payment: { status: 'pending', order: null } });

    expect((await webhook('evt_flow', paymentId)).statusCode).toBe(200);

    const paid = await app.inject({ method: 'GET', url: `/api/payments/${paymentId}`, ...as(aliceToken) });
    expect(paid.json()).toMatchObject({ payment: { status: 'succeeded', order: { status: 'confirmed' } } });
    expect(await offerCounters(db, offerId)).toEqual({ stock: 5, reserved: 0, sold: 3 });
  });

  describe('My purchases', () => {
    async function buy(token: string, offerId: string, quantity: number, eventId: string) {
      const reservationId = (await reserve(token, offerId, quantity)).json().reservation.id as string;
      const paymentId = (await checkout(token, reservationId)).json().paymentId as string;
      await webhook(eventId, paymentId);
    }
    const purchases = (token: string, query = '') =>
      app.inject({ method: 'GET', url: `/api/me/purchases${query}`, ...as(token) });

    it('shows only the current player orders, with offer, quantity, time and status', async () => {
      const a = await createOffer(db, { stock: 9, opensAt: T0, now: T0, name: 'Alice Offer' });
      const b = await createOffer(db, { stock: 9, opensAt: T0, now: T0, name: 'Bob Offer' });
      await buy(aliceToken, a, 2, 'evt_a');
      await buy(bobToken, b, 1, 'evt_b');

      const mine = (await purchases(aliceToken)).json();
      expect(mine.purchases).toHaveLength(1);
      expect(mine.purchases[0]).toMatchObject({
        offerName: 'Alice Offer',
        quantity: 2,
        amountCents: 1998,
        status: 'confirmed',
        purchasedAt: '2026-12-10T12:00:00.000Z',
        gameName: 'Test Game',
      });
      expect(mine.nextCursor).toBeNull();
      expect((await purchases(bobToken)).json().purchases.map((p: { offerName: string }) => p.offerName)).toEqual([
        'Bob Offer',
      ]);
    });

    it('cannot be widened to another player through the query string', async () => {
      const a = await createOffer(db, { stock: 9, opensAt: T0, now: T0, name: 'Alice Offer' });
      await buy(aliceToken, a, 1, 'evt_q');
      const res = await purchases(bobToken, `?player_id=${alice}&playerId=${alice}`);
      expect(res.json().purchases).toEqual([]);
    });

    it('serves image URLs from ASSETS_BASE_URL', async () => {
      const { rows } = await db.query<{ id: string }>(
        `INSERT INTO offers (game_id, name, category, price_cents, image_url, opens_at, stock, created_at)
         VALUES ('test-game', 'Car', 'skin', 500, '/images/offers/test/car.jpg', $1, 5, $1) RETURNING id`,
        [T0],
      );
      await buy(aliceToken, rows[0]!.id, 1, 'evt_img');
      const p = (await purchases(aliceToken)).json().purchases[0];
      expect(p.imageUrl).toBe('https://cdn.example.com/images/offers/test/car.jpg');
    });

    it('pages newest first with a keyset cursor', async () => {
      for (let i = 0; i < 5; i++) {
        const offerId = await createOffer(db, { stock: 9, opensAt: T0, now: T0, name: `Offer ${i}` });
        await buy(aliceToken, offerId, 1, `evt_page_${i}`);
        clock.advanceMinutes(1);
      }
      const page1 = (await purchases(aliceToken, '?limit=2')).json();
      const page2 = (await purchases(aliceToken, `?limit=2&cursor=${page1.nextCursor}`)).json();
      const page3 = (await purchases(aliceToken, `?limit=2&cursor=${page2.nextCursor}`)).json();
      const names = [...page1.purchases, ...page2.purchases, ...page3.purchases].map((p: { offerName: string }) => p.offerName);
      expect(names).toEqual(['Offer 4', 'Offer 3', 'Offer 2', 'Offer 1', 'Offer 0']);
      expect(page3.nextCursor).toBeNull();

      expect((await purchases(aliceToken, '?limit=500')).statusCode).toBe(400);
      expect((await purchases(aliceToken, '?cursor=garbage')).statusCode).toBe(400);
    });
  });
});
