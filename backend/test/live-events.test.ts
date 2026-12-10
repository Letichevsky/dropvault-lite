/**
 * Live updates over SSE, fed by Postgres LISTEN/NOTIFY.
 *
 * Real listening servers and real LISTEN connections: NOTIFY delivery, sockets and timers are
 * infrastructure, so these tests wait for events with timeouts (never fixed sleeps). Business
 * time still comes from the FakeClock. Every client is closed by the test itself.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../src/clock.js';
import type { Db } from '../src/db/pool.js';
import { withTransaction } from '../src/db/tx.js';
import { startCheckout } from '../src/payments/checkout.js';
import { reserve } from '../src/reservations/service.js';
import { createTestDb } from './helpers/db.js';
import { hashToken } from '../src/auth/sessions.js';
import { createGame, createOffer, createPlayers, createPlayerWithPassword, createSessions } from './helpers/fixtures.js';
import { openSse, startLiveServer, type SseClient, type SseEvent } from './helpers/live.js';
import { amountOf, signedWebhook } from './helpers/webhook.js';

const T0 = new Date('2026-12-10T12:00:00.000Z');

describe('live updates (SSE + LISTEN/NOTIFY)', () => {
  const clock = new FakeClock(T0);
  let db: Db;
  let alice: string;
  let bob: string;
  let aliceCookie: Record<string, string>;
  let bobCookie: Record<string, string>;
  const clients: SseClient[] = [];
  const stops: Array<() => Promise<void>> = [];

  const deps = () => ({ db, clock, reservationTtlMinutes: 5 });
  const open = async (url: string, headers: Record<string, string> = {}) => {
    const c = await openSse(url, headers);
    clients.push(c);
    return c;
  };
  const server = async (env: Record<string, string> = {}) => {
    const s = await startLiveServer(db, clock, env);
    stops.push(s.stop);
    return s;
  };
  const isStock = (offerId: string, available?: number) => (e: SseEvent) =>
    e.event === 'stock' && e.data.offerId === offerId && (available === undefined || e.data.available === available);

  beforeAll(async () => {
    db = await createTestDb(clock);
    await createGame(db);
    [alice, bob] = (await createPlayers(db, 2, T0)) as [string, string];
    const [a, b] = (await createSessions(db, [alice, bob], T0)) as [string, string];
    aliceCookie = { cookie: `dv_session=${a}` };
    bobCookie = { cookie: `dv_session=${b}` };
  });

  beforeEach(async () => {
    // Each test closes what it opened, even when it fails.
    for (const c of clients.splice(0)) c.close();
    for (const stop of stops.splice(0)) await stop();
  });

  afterAll(async () => {
    for (const c of clients.splice(0)) c.close();
    for (const stop of stops.splice(0)) await stop();
    await db.end();
  });

  it('starts every stream with hello and the server time', async () => {
    const { url } = await server();
    const client = await open(url);
    expect(client.status).toBe(200);
    const hello = await client.waitFor((e) => e.event === 'hello');
    expect(hello.data).toEqual({ serverTime: T0.toISOString() });
    client.close();
    await client.ended;
  });

  it('pushes free stock after a reservation commits', async () => {
    const { url } = await server();
    const offerId = await createOffer(db, { stock: 5, opensAt: T0, now: T0 });
    const client = await open(url);
    await client.waitFor((e) => e.event === 'hello');

    await reserve(deps(), { offerId, playerId: alice, quantity: 2 });
    const e = await client.waitFor(isStock(offerId));
    expect(e.data).toMatchObject({ offerId, available: 3 });
  });

  it('a rolled-back change sends nothing: the first event is the committed one', async () => {
    const { url } = await server();
    const offerId = await createOffer(db, { stock: 5, opensAt: T0, now: T0 });
    const client = await open(url);
    await client.waitFor((e) => e.event === 'hello');

    await withTransaction(db, async (tx) => {
      await tx.query('UPDATE offers SET reserved = reserved + 4 WHERE id = $1', [offerId]);
      throw new Error('rollback');
    }).catch(() => undefined);
    await reserve(deps(), { offerId, playerId: alice, quantity: 1 });

    await client.waitFor(isStock(offerId));
    const stockEvents = client.events.filter(isStock(offerId));
    expect(stockEvents.map((e) => e.data.available)).toEqual([4]);
  });

  it('payment events reach only their owner', async () => {
    const { url, app } = await server();
    const offerId = await createOffer(db, { stock: 5, opensAt: T0, now: T0 });
    const marker = await createOffer(db, { stock: 5, opensAt: T0, now: T0, name: 'Marker' });
    const aliceStream = await open(url, aliceCookie);
    const bobStream = await open(url, bobCookie);
    const anonStream = await open(url);
    await Promise.all([aliceStream, bobStream, anonStream].map((c) => c.waitFor((e) => e.event === 'hello')));

    const reservation = await reserve(deps(), { offerId, playerId: alice, quantity: 1 });
    const { paymentId } = await startCheckout(deps(), { reservationId: reservation.id, playerId: alice });
    const res = await app.inject(
      signedWebhook(
        { event_id: 'evt_live', payment_id: paymentId, status: 'succeeded', amount_cents: await amountOf(db, paymentId) },
        { now: clock.now() },
      ),
    );
    expect(res.json()).toMatchObject({ outcome: 'order_confirmed' });

    const paid = await aliceStream.waitFor((e) => e.event === 'payment');
    expect(paid.data).toMatchObject({ paymentId, status: 'succeeded', order: { status: 'confirmed' } });

    // A later, unrelated change reaches everyone. Once Bob and the anonymous client have it,
    // they would also have had the earlier payment event if it had been sent to them.
    await reserve(deps(), { offerId: marker, playerId: bob, quantity: 1 });
    await bobStream.waitFor(isStock(marker));
    await anonStream.waitFor(isStock(marker));
    expect(bobStream.events.some((e) => e.event === 'payment')).toBe(false);
    expect(anonStream.events.some((e) => e.event === 'payment')).toBe(false);
  });

  it('works across instances: a change made through one backend reaches clients of another', async () => {
    const a = await server();
    const b = await server();
    const offerId = await createOffer(db, { stock: 3, opensAt: T0, now: T0 });
    const onB = await open(b.url);
    await onB.waitFor((e) => e.event === 'hello');

    const res = await a.app.inject({
      method: 'POST',
      url: `/api/offers/${offerId}/reservations`,
      headers: aliceCookie,
      payload: { quantity: 1 },
    });
    expect(res.statusCode).toBe(201);
    expect((await onB.waitFor(isStock(offerId))).data).toMatchObject({ available: 2 });
  });

  it('coalesces a burst: the last value sent is the final free stock', async () => {
    const { url } = await server({ SSE_COALESCE_MS: '100' });
    const offerId = await createOffer(db, { stock: 20, opensAt: T0, now: T0 });
    const players = await createPlayers(db, 10, T0, 'burst');
    const client = await open(url);
    await client.waitFor((e) => e.event === 'hello');

    await Promise.all(players.map((playerId) => reserve(deps(), { offerId, playerId, quantity: 1 })));
    await client.waitFor(isStock(offerId, 10));
    const values = client.events.filter(isStock(offerId)).map((e) => e.data.available);
    expect(values.at(-1)).toBe(10);
    expect(values.length).toBeLessThanOrEqual(10);
  });

  it('sends a heartbeat comment', async () => {
    const { url } = await server({ SSE_HEARTBEAT_MS: '50' });
    const client = await open(url);
    await client.waitFor((e) => e.event === 'hello');
    await expect.poll(() => client.comments.includes('ping'), { timeout: 2_000 }).toBe(true);
  });

  describe('connection limits and cleanup', () => {
    it('refuses connections over the global limit, and a closed stream frees its slot', async () => {
      const { url, app } = await server({ SSE_MAX_CONNECTIONS: '2' });
      const first = await open(url);
      await open(url);
      const third = await open(url);
      expect(third.status).toBe(503);

      first.close();
      await expect.poll(() => app.live!.size, { timeout: 2_000 }).toBe(1);
      expect((await open(url)).status).toBe(200);
    });

    it('refuses more connections from one IP than allowed', async () => {
      const { url } = await server({ SSE_MAX_CONNECTIONS_PER_IP: '1' });
      expect((await open(url)).status).toBe(200);
      expect((await open(url)).status).toBe(429);
    });

    it('ends a stream after its maximum lifetime (the client reconnects and re-authenticates)', async () => {
      const { url, app } = await server({ SSE_MAX_LIFETIME_MS: '200' });
      const client = await open(url);
      await client.waitFor((e) => e.event === 'hello');
      await client.ended; // ended by the server, not by close()
      expect(app.live!.size).toBe(0);
    });
  });

  it('shutdown ends open streams in preClose, so app.close() does not hang on them', async () => {
    const s = await startLiveServer(db, clock);
    const c1 = await open(s.url);
    const c2 = await open(s.url, aliceCookie);
    await Promise.all([c1, c2].map((c) => c.waitFor((e) => e.event === 'hello')));

    const started = performance.now();
    await s.stop();
    expect(performance.now() - started).toBeLessThan(2_000);
    await Promise.all([c1.ended, c2.ended]);
  });

  it('after the LISTEN connection drops, it reconnects and tells clients to resync', async () => {
    const { url, listener } = await server();
    const client = await open(url);
    await client.waitFor((e) => e.event === 'hello');

    await db.query('SELECT pg_terminate_backend($1)', [listener.backendPid()]);
    await client.waitFor((e) => e.event === 'resync');

    // And it listens again.
    const offerId = await createOffer(db, { stock: 2, opensAt: T0, now: T0 });
    await reserve(deps(), { offerId, playerId: bob, quantity: 1 });
    expect((await client.waitFor(isStock(offerId))).data).toMatchObject({ available: 1 });
  });
  it('a new drop is announced to every stream, also anonymous ones and on other instances', async () => {
    const a = await server();
    const b = await server();
    const anonymousOnB = await open(b.url);
    await anonymousOnB.waitFor((e) => e.event === 'hello');

    // An admin creates the drop through instance A's admin route.
    const [adminId] = (await createPlayers(db, 1, T0, 'live-admin')) as [string];
    await db.query(`UPDATE players SET role = 'admin' WHERE id = $1`, [adminId]);
    const [token] = (await createSessions(db, [adminId], T0)) as [string];
    await db.query(
      `INSERT INTO offers (game_id, name, category, price_cents, image_url, opens_at, stock, created_at)
       VALUES ('test-game', 'Art source', 'skin', 100, '/images/offers/test-game/art.jpg', $1, 1, $1)`,
      [T0],
    );
    const res = await a.app.inject({
      method: 'POST',
      url: '/api/admin/offers',
      headers: { cookie: `dv_session=${token}` },
      payload: {
        gameId: 'test-game',
        name: 'Brand new drop',
        category: 'skin',
        priceCents: 999,
        stock: 7,
        opensAt: T0.toISOString(),
        imageUrl: '/images/offers/test-game/art.jpg',
        coins: null,
      },
    });
    expect(res.statusCode).toBe(201);
    const offerId = res.json().offer.id as string;
    await anonymousOnB.waitFor((e) => e.event === 'offer' && e.data.offerId === offerId);
  });

  it('a rolled-back insert announces nothing', async () => {
    const { url } = await server();
    const client = await open(url);
    await client.waitFor((e) => e.event === 'hello');
    await withTransaction(db, async (tx) => {
      await tx.query(
        `INSERT INTO offers (game_id, name, category, price_cents, opens_at, stock, coins, created_at)
         VALUES ('test-game', 'Never', 'currency_pack', 100, $1, 1, 100, $1)`,
        [T0],
      );
      throw new Error('rollback');
    }).catch(() => undefined);
    const committed = await createOffer(db, { stock: 1, opensAt: T0, now: T0, name: 'Committed' });
    await client.waitFor((e) => e.event === 'offer');
    expect(client.events.filter((e) => e.event === 'offer').map((e) => e.data.offerId)).toEqual([committed]);
  });

  describe('streams are bound to the session (from review)', () => {
    const cookie = (token: string) => ({ cookie: `dv_session=${token}` });
    const stillOpen = async (clients: SseClient[]) => {
      // A later public event proves these streams are still connected.
      const offerId = await createOffer(db, { stock: 9, opensAt: T0, now: T0, name: 'Probe' });
      await reserve(deps(), { offerId, playerId: bob, quantity: 1 });
      await Promise.all(clients.map((c) => c.waitFor(isStock(offerId))));
    };

    it("logout closes that session's streams on every instance; other sessions and anonymous streams stay", async () => {
      const x = await server();
      const y = await server();
      const [laptop, phone] = (await createSessions(db, [alice, alice], T0)) as [string, string];
      const onX = await open(x.url, cookie(laptop));
      const onY = await open(y.url, cookie(laptop));
      const otherDevice = await open(y.url, cookie(phone));
      const anonymous = await open(y.url);
      await Promise.all([onX, onY, otherDevice, anonymous].map((c) => c.waitFor((e) => e.event === 'hello')));

      const out = await x.app.inject({ method: 'POST', url: '/api/auth/logout', headers: cookie(laptop) });
      expect(out.statusCode).toBe(204);

      await Promise.all([onX.ended, onY.ended]); // closed by the servers, not by the test
      await stillOpen([otherDevice, anonymous]);
    });

    it("another player logging in on the same device closes the previous player's stream", async () => {
      const { url, app } = await server();
      await createPlayerWithPassword(db, 'carol', 'carol-pass', T0);
      const [aliceSession] = (await createSessions(db, [alice], T0)) as [string];
      const aliceStream = await open(url, cookie(aliceSession));
      await aliceStream.waitFor((e) => e.event === 'hello');

      // Carol logs in in the same browser: the request still carries Alice's cookie.
      const res = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        headers: cookie(aliceSession),
        payload: { username: 'carol', password: 'carol-pass' },
      });
      expect(res.statusCode).toBe(200);

      await aliceStream.ended;
      const { rows } = await db.query('SELECT 1 FROM sessions WHERE token_hash = $1', [hashToken(aliceSession)]);
      expect(rows).toHaveLength(0);
    });

    it('a stream never outlives its session', async () => {
      const { url } = await server();
      const token = 'short-lived-session-token-for-the-stream-test';
      await db.query(
        `INSERT INTO sessions (token_hash, player_id, created_at, expires_at) VALUES ($1, $2, $3, $4)`,
        [hashToken(token), alice, T0, new Date(T0.getTime() + 200)],
      );
      const client = await open(url, cookie(token));
      await client.waitFor((e) => e.event === 'hello');
      await client.ended; // well before the 15-minute stream lifetime
    });
  });
});
