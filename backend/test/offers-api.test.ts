import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../src/clock.js';
import type { Db } from '../src/db/pool.js';
import { buildTestApp } from './helpers/app.js';
import { createTestDb } from './helpers/db.js';
import { createPlayers } from './helpers/fixtures.js';

const T0 = new Date('2026-12-10T12:00:00.000Z');
const min = (n: number) => new Date(T0.getTime() + n * 60_000);

interface ListedOffer {
  id: string;
  name: string;
  gameId: string;
  category: string;
  available: number;
  status: string;
  imageUrl: string | null;
  opensAt: string;
}

describe('offer list API', () => {
  let clock: FakeClock;
  let db: Db;
  let app: FastifyInstance;
  let player: string;

  beforeAll(async () => {
    db = await createTestDb(new FakeClock(T0));
    await db.query(`
      INSERT INTO games (id, name, cover_url, logo_url, backdrop_url, coin_url) VALUES
        ('alpha', 'Alpha Game', '/images/games/alpha-tile.jpg', '/images/games/alpha-logo.svg',
         '/images/games/alpha-backdrop.jpg', '/images/games/alpha-coin.svg'),
        ('beta', 'Beta Game', '/images/games/beta-tile.jpg', '/images/games/beta-logo.svg',
         '/images/games/beta-backdrop.jpg', '/images/games/beta-coin.svg')`);
    [player] = (await createPlayers(db, 1, T0)) as [string];
  });

  beforeEach(async () => {
    clock = new FakeClock(T0);
    app = buildTestApp(db, clock, { ASSETS_BASE_URL: 'https://cdn.example.com' }).app;
    await db.query('TRUNCATE orders, webhook_events, payments, reservations, offers CASCADE');
  });

  afterAll(async () => {
    await db.end();
  });

  async function offer(
    name: string,
    opensAt: Date,
    opts: { game?: string; category?: string; stock?: number; coins?: number } = {},
  ) {
    const category = opts.category ?? 'skin';
    const coins = opts.coins ?? (category === 'currency_pack' ? 100 : null);
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO offers (game_id, name, category, price_cents, image_url, opens_at, stock, coins, created_at)
       VALUES ($1, $2, $3, 500, $4, $5, $6, $8, $7) RETURNING id`,
      [
        opts.game ?? 'alpha',
        name,
        category,
        category === 'currency_pack' ? null : '/images/offers/alpha/car.jpg',
        opensAt,
        opts.stock ?? 10,
        T0,
        coins,
      ],
    );
    return rows[0]!.id;
  }

  const list = async (query: Record<string, string> = {}) => {
    const res = await app.inject({ method: 'GET', url: '/api/offers', query });
    return { res, body: res.json() as { offers: ListedOffer[]; nextCursor: string | null; serverTime: string } };
  };

  async function walk(query: Record<string, string>, between?: () => void): Promise<string[]> {
    const names: string[] = [];
    let cursor: string | null = null;
    do {
      const { body } = await list(cursor ? { ...query, cursor } : query);
      names.push(...body.offers.map((o) => o.name));
      cursor = body.nextCursor;
      between?.();
    } while (cursor);
    return names;
  }

  describe('sort order and paging', () => {
    beforeEach(async () => {
      await offer('Live old', min(-120));
      await offer('Live new', min(-5));
      await offer('Live mid', min(-60));
      await offer('Soon', min(2));
      await offer('Later', min(90));
      await offer('Tomorrow', min(24 * 60));
    });

    it('live drops newest first, then upcoming soonest first, across small pages', async () => {
      expect(await walk({ limit: '2' })).toEqual(['Live new', 'Live mid', 'Live old', 'Soon', 'Later', 'Tomorrow']);
    });

    it('every page is small and the last one has no cursor', async () => {
      const { body } = await list({ limit: '4' });
      expect(body.offers).toHaveLength(4);
      expect(body.nextCursor).not.toBeNull();
      const next = await list({ limit: '4', cursor: body.nextCursor! });
      expect(next.body.offers.map((o) => o.name)).toEqual(['Later', 'Tomorrow']);
      expect(next.body.nextCursor).toBeNull();
    });

    it('a drop that opens while the player scrolls is neither repeated nor skipped', async () => {
      // After the first page, "Soon" opens. The cursor keeps the segments of the first page.
      let first = true;
      const names = await walk({ limit: '2' }, () => {
        if (first) clock.advanceMinutes(3);
        first = false;
      });
      expect(names).toEqual(['Live new', 'Live mid', 'Live old', 'Soon', 'Later', 'Tomorrow']);
      // A fresh list (no cursor) uses the new time: "Soon" is now the newest live drop.
      expect((await walk({ limit: '10' }))[0]).toBe('Soon');
    });

    it('upcoming only: soonest first, paged, never a live drop (the home page shelf)', async () => {
      expect(await walk({ upcoming: 'true', limit: '2' })).toEqual(['Soon', 'Later', 'Tomorrow']);
      expect(await walk({ live: 'true', limit: '2' })).toEqual(['Live new', 'Live mid', 'Live old']);
      // A drop that opens while the player scrolls: the frozen time keeps the list stable.
      let first = true;
      const names = await walk({ upcoming: 'true', limit: '1' }, () => {
        if (first) clock.advanceMinutes(3);
        first = false;
      });
      expect(names).toEqual(['Soon', 'Later', 'Tomorrow']);
      // A fresh list uses the new time: "Soon" has opened and left the shelf.
      expect(await walk({ upcoming: 'true', limit: '10' })).toEqual(['Later', 'Tomorrow']);
    });

    it('in stock only: no sold-out drops (the home "Live now" shelf); counts expired holds as free', async () => {
      const soldOut = await offer('Live sold out', min(-1));
      await db.query('UPDATE offers SET sold = stock WHERE id = $1', [soldOut]);
      // Every unit held by a reservation whose window has ended (not swept yet): still for sale.
      const held = await offer('Live held by an ended reservation', min(-2), { stock: 2 });
      await db.query('UPDATE offers SET reserved = 2 WHERE id = $1', [held]);
      await db.query(
        `INSERT INTO reservations (offer_id, player_id, quantity, status, created_at, expires_at)
         VALUES ($1, $2, 2, 'active', $3, $4)`,
        [held, player, min(-6), min(-1)],
      );
      expect(await walk({ live: 'true', limit: '10' })).toContain('Live sold out');
      expect(await walk({ live: 'true', inStock: 'true', limit: '2' })).toEqual([
        'Live held by an ended reservation',
        'Live new',
        'Live mid',
        'Live old',
      ]);
      expect((await list({ inStock: 'maybe' })).res.statusCode).toBe(400);
    });

    it('live and upcoming together are rejected', async () => {
      const { res } = await list({ live: 'true', upcoming: 'true' });
      expect(res.statusCode).toBe(400);
      expect(res.json()).toMatchObject({ error: 'INVALID_QUERY', issues: [{ field: 'upcoming' }] });
      expect((await list({ upcoming: 'yes' })).res.statusCode).toBe(400);
    });

    it('rejects a page size above the maximum and a forged cursor', async () => {
      expect((await list({ limit: '31' })).res.statusCode).toBe(400);
      expect((await list({ cursor: 'garbage' })).res.json()).toEqual({ error: 'INVALID_CURSOR' });
      const forged = Buffer.from(JSON.stringify({ v: 1, a: 0, s: 2, t: 0, id: 'x' })).toString('base64url');
      expect((await list({ cursor: forged })).res.statusCode).toBe(400);
    });
  });

  describe('search by name', () => {
    beforeEach(async () => {
      await offer('BMW M3 E46', min(-1));
      await offer('100% Pack', min(-1), { category: 'currency_pack' });
      await offer('1000 Pack', min(-1), { category: 'currency_pack' });
      await offer('A_B Bundle', min(-1), { category: 'bundle' });
      await offer('AXB Bundle', min(-1), { category: 'bundle' });
      await offer('Back\\slash', min(-1));
    });

    const names = async (q: string) => (await list({ q })).body.offers.map((o) => o.name).sort();

    it('is a case-insensitive substring match', async () => {
      expect(await names('m3 e4')).toEqual(['BMW M3 E46']);
    });

    it('matches % and _ literally, not as wildcards', async () => {
      expect(await names('%')).toEqual(['100% Pack']);
      expect(await names('A_B')).toEqual(['A_B Bundle']);
      expect(await names('_')).toEqual(['A_B Bundle']);
      expect(await names('\\')).toEqual(['Back\\slash']);
    });

    it('ignores an empty search and rejects an overlong one', async () => {
      expect((await list({ q: '   ' })).body.offers).toHaveLength(6);
      expect((await list({ q: 'x'.repeat(101) })).res.statusCode).toBe(400);
    });
  });

  describe('filters', () => {
    beforeEach(async () => {
      await offer('A live skin', min(-10), { game: 'alpha', category: 'skin' });
      await offer('A soon bundle', min(30), { game: 'alpha', category: 'bundle' });
      await offer('B live pack', min(-10), { game: 'beta', category: 'currency_pack' });
      await offer('B day-after bundle', min(2 * 24 * 60), { game: 'beta', category: 'bundle' });
    });

    const names = async (query: Record<string, string>) => (await list(query)).body.offers.map((o) => o.name).sort();

    it('by game, by category, and both', async () => {
      expect(await names({ game: 'beta' })).toEqual(['B day-after bundle', 'B live pack']);
      expect(await names({ category: 'bundle' })).toEqual(['A soon bundle', 'B day-after bundle']);
      expect(await names({ game: 'alpha', category: 'bundle' })).toEqual(['A soon bundle']);
      expect(await names({ game: 'nope' })).toEqual([]);
    });

    it('live only', async () => {
      expect(await names({ live: 'true' })).toEqual(['A live skin', 'B live pack']);
    });

    it('opening date range, inclusive at both ends', async () => {
      expect(
        await names({ opensFrom: min(-10).toISOString(), opensTo: min(30).toISOString() }),
      ).toEqual(['A live skin', 'A soon bundle', 'B live pack']);
      expect(await names({ opensFrom: min(31).toISOString() })).toEqual(['B day-after bundle']);
    });

    it('rejects invalid values', async () => {
      expect((await list({ category: 'car' })).res.statusCode).toBe(400);
      expect((await list({ opensFrom: 'yesterday' })).res.statusCode).toBe(400);
      expect(
        (await list({ opensFrom: min(10).toISOString(), opensTo: min(0).toISOString() })).res.json(),
      ).toMatchObject({ error: 'INVALID_QUERY' });
    });
  });

  describe('did you mean (typo tolerance)', () => {
    beforeEach(async () => {
      await offer('Porsche 911 930', min(-5));
      await offer('Porsche 911 992', min(-90));
      await offer('Nissan Skyline R34', min(-5), { game: 'beta' });
      await offer('BMW M3 E46', min(-5));
      // Shares letters with "xyzzy" (word similarity ~0.17): only the threshold keeps it out.
      await offer('BMW X5 G05', min(-5));
    });

    const search = async (query: Record<string, string>) => {
      const { body } = await list(query);
      return { names: body.offers.map((o) => o.name), match: (body as unknown as { match: string }).match, next: body.nextCursor };
    };

    it('an exact substring match is returned as is, without suggestions', async () => {
      expect(await search({ q: 'porsche' })).toMatchObject({ match: 'exact', names: ['Porsche 911 930', 'Porsche 911 992'] });
    });

    it('a typo with no exact match returns the closest names, labelled similar, best first', async () => {
      const r = await search({ q: 'porshe 930' });
      expect(r.match).toBe('similar');
      expect(r.names[0]).toBe('Porsche 911 930');
      expect(r.names).not.toContain('BMW M3 E46');
      expect(r.next).toBeNull();
      expect((await search({ q: 'skylin' })).names).toEqual(['Nissan Skyline R34']);
    });

    it('keeps the other filters in suggestions', async () => {
      expect((await search({ q: 'skylin', game: 'alpha' })).names).toEqual([]);
      expect((await search({ q: 'porshe', live: 'true' })).names.sort()).toEqual(['Porsche 911 930', 'Porsche 911 992']);
      expect((await search({ q: 'porshe', upcoming: 'true' })).names).toEqual([]);
    });

    it('unrelated input gets no suggestions', async () => {
      expect(await search({ q: 'xyzzy' })).toMatchObject({ match: 'similar', names: [] });
    });

    it('lists without a search are always exact', async () => {
      expect((await search({})).match).toBe('exact');
    });
  });

  describe('free stock, status, images, time', () => {
    async function hold(offerId: string, quantity: number, expiresAt: Date) {
      await db.query('UPDATE offers SET reserved = reserved + $2 WHERE id = $1', [offerId, quantity]);
      await db.query(
        `INSERT INTO reservations (offer_id, player_id, quantity, status, created_at, expires_at)
         VALUES ($1, $2, $3, 'active', $4, $5)`,
        [offerId, player, quantity, min(-10), expiresAt],
      );
    }

    it('does not count reservations whose window has already ended, even before the sweeper', async () => {
      const id = await offer('Car', min(-30), { stock: 5 });
      await hold(id, 2, min(-1)); // expired, not yet released
      const { body } = await list();
      expect(body.offers[0]).toMatchObject({ id, available: 5 });

      await db.query('TRUNCATE reservations CASCADE');
      await db.query('UPDATE offers SET reserved = 0 WHERE id = $1', [id]);
      await hold(id, 2, min(4)); // still running
      expect((await list()).body.offers[0]).toMatchObject({ id, available: 3 });
    });

    it('reports upcoming, live and sold out, with serverTime for countdowns', async () => {
      await offer('Upcoming', min(5));
      const soldOut = await offer('Gone', min(-5), { stock: 1 });
      await hold(soldOut, 1, min(4));
      await offer('Open', min(-6));
      const { body, res } = await list();
      expect(Object.fromEntries(body.offers.map((o) => [o.name, o.status]))).toEqual({
        Upcoming: 'upcoming',
        Gone: 'sold_out',
        Open: 'live',
      });
      expect(body.serverTime).toBe(T0.toISOString());
      expect(res.headers['cache-control']).toBe('no-store');
    });

    it('serves images through ASSETS_BASE_URL; currency packs have none', async () => {
      await offer('Car', min(-1));
      await offer('Coins', min(-1), { category: 'currency_pack' });
      const byName = Object.fromEntries((await list()).body.offers.map((o) => [o.name, o.imageUrl]));
      expect(byName).toEqual({ Car: 'https://cdn.example.com/images/offers/alpha/car.jpg', Coins: null });
    });

    it('lists games with all their art through ASSETS_BASE_URL, cacheable', async () => {
      const res = await app.inject({ method: 'GET', url: '/api/games' });
      expect(res.headers['cache-control']).toBe('public, max-age=300');
      const art = (g: string) => ({
        coverUrl: `https://cdn.example.com/images/games/${g}-tile.jpg`,
        logoUrl: `https://cdn.example.com/images/games/${g}-logo.svg`,
        backdropUrl: `https://cdn.example.com/images/games/${g}-backdrop.jpg`,
        coinUrl: `https://cdn.example.com/images/games/${g}-coin.svg`,
      });
      expect(res.json()).toEqual({
        games: [
          { id: 'alpha', name: 'Alpha Game', ...art('alpha') },
          { id: 'beta', name: 'Beta Game', ...art('beta') },
        ],
      });
    });

    it('returns coins: pack amount, bundle bonus, none for a car', async () => {
      await offer('1200 Pack', min(-1), { category: 'currency_pack', coins: 1200 });
      await offer('Line-up', min(-1), { category: 'bundle', coins: 500 });
      await offer('Car', min(-1));
      const byName = Object.fromEntries(
        (await list()).body.offers.map((o) => [o.name, (o as unknown as { coins: number | null }).coins]),
      );
      expect(byName).toEqual({ '1200 Pack': 1200, 'Line-up': 500, Car: null });
    });
  });
});
