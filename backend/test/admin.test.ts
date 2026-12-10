import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../src/clock.js';
import type { Db } from '../src/db/pool.js';
import { startCheckout } from '../src/payments/checkout.js';
import { handlePaymentWebhook } from '../src/payments/webhook.js';
import { reserve } from '../src/reservations/service.js';
import { buildTestApp } from './helpers/app.js';
import { createTestDb } from './helpers/db.js';
import { createGame, createPlayerWithPassword, createSessions, TEST_GAME_ID } from './helpers/fixtures.js';

const T0 = new Date('2026-12-10T12:00:00.000Z');
const IMG_A = '/images/offers/test-game/car-a.jpg';
const IMG_OTHER = '/images/offers/other-game/car-b.jpg';

describe('admin', () => {
  const clock = new FakeClock(T0);
  let db: Db;
  let app: FastifyInstance;
  let adminId: string;
  let alice: string;
  let bob: string;
  let adminCookie: { cookie: string };
  let aliceCookie: { cookie: string };

  beforeAll(async () => {
    db = await createTestDb(clock);
    await createGame(db);
    await db.query(
      `INSERT INTO games (id, name, cover_url, logo_url, backdrop_url, coin_url)
       VALUES ('other-game', 'Other', '/images/games/o-tile.jpg', '/images/games/o-logo.svg',
               '/images/games/o-backdrop.jpg', '/images/games/o-coin.svg')`,
    );
    adminId = await createPlayerWithPassword(db, 'root', 'root-pass', T0);
    await db.query(`UPDATE players SET role = 'admin' WHERE id = $1`, [adminId]);
    alice = await createPlayerWithPassword(db, 'alice', 'alice-pass', T0);
    bob = await createPlayerWithPassword(db, 'bob', 'bob-pass', T0);
    const [a, b] = (await createSessions(db, [adminId, alice], T0)) as [string, string];
    adminCookie = { cookie: `dv_session=${a}` };
    aliceCookie = { cookie: `dv_session=${b}` };
    app = buildTestApp(db, clock).app;
  });

  beforeEach(async () => {
    await db.query('TRUNCATE orders, webhook_events, payments, reservations, offers CASCADE');
    // Existing art: one image in each game.
    await db.query(
      `INSERT INTO offers (game_id, name, category, price_cents, image_url, opens_at, stock, created_at) VALUES
         ($1, 'Car A', 'skin', 500, $2, $4, 5, $4),
         ('other-game', 'Car B', 'skin', 500, $3, $4, 5, $4)`,
      [TEST_GAME_ID, IMG_A, IMG_OTHER, T0],
    );
  });

  afterAll(async () => {
    await db.end();
  });

  const drop = (patch: Record<string, unknown> = {}) => ({
    gameId: TEST_GAME_ID,
    name: 'Rare Car',
    category: 'skin',
    priceCents: 4999,
    stock: 3,
    opensAt: new Date(T0.getTime() + 600_000).toISOString(),
    imageUrl: IMG_A,
    coins: null,
    ...patch,
  });
  const create = (body: unknown, headers: Record<string, string> = adminCookie) =>
    app.inject({ method: 'POST', url: '/api/admin/offers', headers, payload: body as object });
  const offerCount = async () => Number((await db.query('SELECT count(*) FROM offers')).rows[0].count);

  describe('access, checked on the server', () => {
    it('anonymous gets 401, a player 403, on every admin route', async () => {
      for (const [method, url] of [
        ['GET', '/api/admin/images'],
        ['GET', '/api/admin/orders'],
        ['POST', '/api/admin/offers'],
      ] as const) {
        const anon = await app.inject({ method, url, payload: method === 'POST' ? drop() : undefined });
        expect(anon.statusCode, `${method} ${url} anonymous`).toBe(401);
        const player = await app.inject({ method, url, headers: aliceCookie, payload: method === 'POST' ? drop() : undefined });
        expect(player.statusCode, `${method} ${url} player`).toBe(403);
      }
      expect(await offerCount()).toBe(2);
    });

    it('the same CSRF guard applies: a cross-site create is rejected even for an admin', async () => {
      const res = await create(drop(), { ...adminCookie, origin: 'https://evil.example' });
      expect(res.statusCode).toBe(403);
      expect(res.json()).toEqual({ error: 'CROSS_SITE_REQUEST_REJECTED' });
      expect(await offerCount()).toBe(2);
    });

    it('the session tells the client the role', async () => {
      const me = await app.inject({ method: 'GET', url: '/api/auth/me', headers: adminCookie });
      expect(me.json()).toMatchObject({ player: { username: 'root', role: 'admin' } });
    });
  });

  it('lists the images an admin can pick, per game', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/admin/images', headers: adminCookie });
    expect(res.json()).toEqual({
      games: [
        { gameId: 'other-game', images: [{ url: IMG_OTHER, path: IMG_OTHER, usedBy: 'Car B' }] },
        { gameId: TEST_GAME_ID, images: [{ url: IMG_A, path: IMG_A, usedBy: 'Car A' }] },
      ],
    });
  });

  describe('creating a drop', () => {
    it('creates it, records who did, and players can list it', async () => {
      const res = await create(drop());
      expect(res.statusCode).toBe(201);
      const id = res.json().offer.id as string;
      const { rows } = await db.query('SELECT name, created_by, reserved, sold FROM offers WHERE id = $1', [id]);
      expect(rows[0]).toEqual({ name: 'Rare Car', created_by: adminId, reserved: 0, sold: 0 });
      const list = await app.inject({ method: 'GET', url: '/api/offers?q=Rare' });
      expect(list.json().offers.map((o: { name: string }) => o.name)).toEqual(['Rare Car']);
    });

    it('a coin pack takes coins and no image; a bundle may have bonus coins', async () => {
      expect((await create(drop({ category: 'currency_pack', imageUrl: null, coins: 1200 }))).statusCode).toBe(201);
      expect((await create(drop({ category: 'bundle', coins: 500 }))).statusCode).toBe(201);
      expect((await create(drop({ category: 'bundle', coins: null }))).statusCode).toBe(201);
    });

    it('rejects drops that break the category rules, with field messages, writing nothing', async () => {
      const cases: Array<[Record<string, unknown>, string]> = [
        [{ category: 'currency_pack', imageUrl: null, coins: null }, 'coins'],
        [{ category: 'currency_pack', coins: 100 }, 'imageUrl'],
        [{ category: 'skin', coins: 100 }, 'coins'],
        [{ category: 'bundle', imageUrl: null }, 'imageUrl'],
        [{ priceCents: 0 }, 'priceCents'],
        [{ stock: 0 }, 'stock'],
        [{ name: '   ' }, 'name'],
        [{ opensAt: 'tomorrow' }, 'opensAt'],
        [{ imageUrl: 'https://evil.example/x.jpg' }, 'imageUrl'],
      ];
      for (const [patch, field] of cases) {
        const res = await create(drop(patch));
        expect(res.statusCode, JSON.stringify(patch)).toBe(400);
        expect(res.json().issues.map((i: { field: string }) => i.field), JSON.stringify(patch)).toContain(field);
      }
      expect(await offerCount()).toBe(2);
    });

    it('accepts only an image of the same game that exists in the project', async () => {
      for (const imageUrl of [IMG_OTHER, '/images/offers/test-game/not-a-file.jpg']) {
        const res = await create(drop({ imageUrl }));
        expect(res.statusCode).toBe(400);
        expect(res.json()).toEqual({ error: 'INVALID_DROP', issues: [{ field: 'imageUrl', message: 'Pick one of this game’s images.' }] });
      }
      expect((await create(drop({ gameId: 'no-such-game' }))).json().issues[0].field).toBe('gameId');
      expect(await offerCount()).toBe(2);
    });
  });

  describe('orders of all players', () => {
    async function buy(playerId: string, eventId: string, at: Date) {
      const c = new FakeClock(at);
      const { rows } = await db.query<{ id: string }>(
        `INSERT INTO offers (game_id, name, category, price_cents, image_url, opens_at, stock, created_at)
         VALUES ($1, $2, 'skin', 1000, $3, $4, 5, $4) RETURNING id`,
        [TEST_GAME_ID, `Car for ${eventId}`, IMG_A, T0],
      );
      const r = await reserve({ db, clock: c, reservationTtlMinutes: 5 }, { offerId: rows[0]!.id, playerId, quantity: 2 });
      const p = await startCheckout({ db, clock: c }, { reservationId: r.id, playerId });
      await handlePaymentWebhook({ db, clock: c }, { eventId, paymentId: p.paymentId, status: 'succeeded', amountCents: p.amountCents }, {});
    }

    beforeEach(async () => {
      await buy(alice, 'e1', new Date(T0.getTime() + 1_000));
      await buy(bob, 'e2', new Date(T0.getTime() + 2_000));
      await buy(alice, 'e3', new Date(T0.getTime() + 3_000));
      await db.query(`UPDATE orders SET status = 'refund_required' WHERE created_at = $1`, [new Date(T0.getTime() + 2_000)]);
    });

    const orders = (query = '') => app.inject({ method: 'GET', url: `/api/admin/orders${query}`, headers: adminCookie });

    it('shows player, item, quantity, amount, time and status, newest first', async () => {
      const body = (await orders()).json();
      expect(body.orders.map((o: { playerUsername: string; offerName: string; status: string }) => [o.playerUsername, o.offerName, o.status])).toEqual([
        ['alice', 'Car for e3', 'confirmed'],
        ['bob', 'Car for e2', 'refund_required'],
        ['alice', 'Car for e1', 'confirmed'],
      ]);
      expect(body.orders[0]).toMatchObject({ quantity: 2, amountCents: 2000, gameName: 'Test Game', createdAt: new Date(T0.getTime() + 3_000).toISOString() });
    });

    it('pages with a cursor and filters by status', async () => {
      const first = (await orders('?limit=2')).json();
      const second = (await orders(`?limit=2&cursor=${first.nextCursor}`)).json();
      expect([...first.orders, ...second.orders].map((o: { offerName: string }) => o.offerName)).toEqual(['Car for e3', 'Car for e2', 'Car for e1']);
      expect(second.nextCursor).toBeNull();
      expect((await orders('?status=refund_required')).json().orders.map((o: { playerUsername: string }) => o.playerUsername)).toEqual(['bob']);
      expect((await orders('?status=lost')).statusCode).toBe(400);
    });
  });
});
