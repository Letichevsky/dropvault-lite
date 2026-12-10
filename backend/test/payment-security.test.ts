/**
 * Payment security (independent review, fix/payment-security):
 *  1. The webhook must be signed: a player who knows their payment id must not be able to
 *     confirm it themselves.
 *  2. The amount cannot be tampered with: the pay link is signed, and the signed webhook's
 *     amount must equal the payment intent's amount.
 */
import { createHmac } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../src/clock.js';
import type { Db } from '../src/db/pool.js';
import { buildTestApp, WARN, type LogLine } from './helpers/app.js';
import { createTestDb } from './helpers/db.js';
import { createGame, createOffer, createPlayers, createSessions, offerCounters, paymentSnapshot } from './helpers/fixtures.js';
import { signedWebhook, TEST_PAYMENT_SECRET } from './helpers/webhook.js';

const T0 = new Date('2026-12-10T12:00:00.000Z');
const ERROR = 50;

describe('payment security', () => {
  let clock: FakeClock;
  let db: Db;
  let app: FastifyInstance;
  let logs: LogLine[];
  let player: string;
  let token: string;
  let offerId: string;
  let reservationId: string;
  let paymentId: string;
  let payUrl: URL;

  beforeAll(async () => {
    db = await createTestDb(new FakeClock(T0));
    await createGame(db);
    [player] = (await createPlayers(db, 1, T0)) as [string];
  });

  // Each test: a fresh player session, a 2-unit reservation (2 x 999 = 1998) and its intent.
  beforeEach(async () => {
    clock = new FakeClock(T0);
    ({ app, logs } = buildTestApp(db, clock));
    await db.query('TRUNCATE orders, webhook_events, payments, reservations, offers, sessions CASCADE');
    [token] = (await createSessions(db, [player], T0)) as [string];
    offerId = await createOffer(db, { stock: 5, opensAt: T0, now: T0, name: 'BMW M3 E46' });
    const r = await app.inject({
      method: 'POST',
      url: `/api/offers/${offerId}/reservations`,
      cookies: { dv_session: token },
      payload: { quantity: 2 },
    });
    reservationId = r.json().reservation.id;
    const c = await app.inject({ method: 'POST', url: `/api/reservations/${reservationId}/checkout`, cookies: { dv_session: token } });
    paymentId = c.json().paymentId;
    payUrl = new URL(c.json().payUrl);
  });

  afterAll(async () => {
    await db.end();
  });

  const body = (overrides: Record<string, unknown> = {}) => ({
    event_id: 'evt_sec',
    payment_id: paymentId,
    status: 'succeeded',
    amount_cents: 1998,
    ...overrides,
  });

  async function expectRejectedUnchanged(res: Promise<{ statusCode: number; json: () => unknown }>, status: number, error: string) {
    const before = await paymentSnapshot(db);
    const r = await res;
    expect(r.statusCode).toBe(status);
    expect(r.json()).toMatchObject({ error });
    expect(await paymentSnapshot(db)).toEqual(before);
    expect(await offerCounters(db, offerId)).toEqual({ stock: 5, reserved: 2, sold: 0 });
  }

  it('baseline: a correctly signed webhook with the right amount confirms the order', async () => {
    const res = await app.inject(signedWebhook(body(), { now: clock.now() }));
    expect(res.json()).toMatchObject({ outcome: 'order_confirmed' });
    expect(await offerCounters(db, offerId)).toEqual({ stock: 5, reserved: 0, sold: 2 });
  });

  describe('forged webhooks: 401, nothing written', () => {
    it('the attack from the review: the player posts "succeeded" for their own payment, unsigned', async () => {
      await expectRejectedUnchanged(
        app.inject({ method: 'POST', url: '/api/webhooks/payments', payload: body() }),
        401,
        'INVALID_SIGNATURE',
      );
      expect(logs.some((l) => l.level === WARN && /bad signature/.test(l.msg) && l.reason === 'missing')).toBe(true);
    });

    it('signed with a different secret', async () => {
      await expectRejectedUnchanged(
        app.inject(signedWebhook(body(), { now: clock.now(), secret: 'some-other-secret-0123456789-abcdefgh' })),
        401,
        'INVALID_SIGNATURE',
      );
    });

    it('a valid signature, but the body was changed after signing', async () => {
      const req = signedWebhook(body({ amount_cents: 1998 }), { now: clock.now() });
      req.payload = JSON.stringify(body({ amount_cents: 1 }));
      await expectRejectedUnchanged(app.inject(req), 401, 'INVALID_SIGNATURE');
    });

    it('a malformed signature header', async () => {
      for (const header of ['v1=abc', 't=abc,v1=00', `t=${T0.getTime() / 1000},v1=${'0'.repeat(63)}`, 'garbage']) {
        const req = signedWebhook(body(), { now: clock.now() });
        req.headers = { ...req.headers, 'x-signature': header };
        await expectRejectedUnchanged(app.inject(req), 401, 'INVALID_SIGNATURE');
      }
    });

    it('an old timestamp (replay of a captured request) and one too far in the future', async () => {
      const nowS = T0.getTime() / 1000;
      await expectRejectedUnchanged(
        app.inject(signedWebhook(body(), { now: clock.now(), timestamp: nowS - 301 })),
        401,
        'INVALID_SIGNATURE',
      );
      await expectRejectedUnchanged(
        app.inject(signedWebhook(body(), { now: clock.now(), timestamp: nowS + 301 })),
        401,
        'INVALID_SIGNATURE',
      );
      expect(logs.some((l) => l.reason === 'stale')).toBe(true);
      // Inside the 5-minute tolerance it is accepted.
      const ok = await app.inject(signedWebhook(body(), { now: clock.now(), timestamp: nowS - 299 }));
      expect(ok.json()).toMatchObject({ outcome: 'order_confirmed' });
    });

    it('the signature is checked against the clock: a captured request stops working after 5 minutes', async () => {
      const captured = signedWebhook(body({ status: 'failed' }), { now: clock.now() });
      clock.advanceMs(301_000);
      await expectRejectedUnchanged(app.inject(captured), 401, 'INVALID_SIGNATURE');
    });
  });

  describe('tampered amount', () => {
    it('a signed webhook whose amount differs from the intent creates no order', async () => {
      await expectRejectedUnchanged(
        app.inject(signedWebhook(body({ amount_cents: 1 }), { now: clock.now() })),
        422,
        'AMOUNT_MISMATCH',
      );
      expect(logs.some((l) => l.level === ERROR && /amount does not match/.test(l.msg))).toBe(true);
      expect((await db.query('SELECT status FROM payments WHERE id = $1', [paymentId])).rows[0]).toEqual({ status: 'pending' });

      // The honest amount still works afterwards (the rejected event was not recorded).
      const ok = await app.inject(signedWebhook(body(), { now: clock.now() }));
      expect(ok.json()).toMatchObject({ outcome: 'order_confirmed' });
    });

    it('the pay link carries an HMAC over payment id, amount, description, return URL and expiry', async () => {
      const q = Object.fromEntries(payUrl.searchParams);
      expect(q).toMatchObject({ amount_cents: '1998', description: 'BMW M3 E46 x2', expires: String(T0.getTime() / 1000 + 3600) });
      const expected = createHmac('sha256', TEST_PAYMENT_SECRET)
        .update(JSON.stringify(['pay-link-v1', paymentId, 1998, 'BMW M3 E46 x2', q.return_url, Number(q.expires)]))
        .digest('hex');
      expect(q.sig).toBe(expected);

      // Changing the amount in the URL breaks the signature.
      const tampered = createHmac('sha256', TEST_PAYMENT_SECRET)
        .update(JSON.stringify(['pay-link-v1', paymentId, 1, 'BMW M3 E46 x2', q.return_url, Number(q.expires)]))
        .digest('hex');
      expect(tampered).not.toBe(q.sig);
    });

    it('a checkout retry returns the amount stored in the intent, not the current price', async () => {
      await db.query('UPDATE offers SET price_cents = 1 WHERE id = $1', [offerId]);
      const retry = await app.inject({ method: 'POST', url: `/api/reservations/${reservationId}/checkout`, cookies: { dv_session: token } });
      expect(retry.json()).toMatchObject({ paymentId, amountCents: 1998 });
      expect(new URL(retry.json().payUrl).searchParams.get('amount_cents')).toBe('1998');
    });
  });
});
