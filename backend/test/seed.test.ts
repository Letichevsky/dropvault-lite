import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { verifyPassword } from '../src/auth/password.js';
import { FakeClock } from '../src/clock.js';
import type { Db } from '../src/db/pool.js';
import { SEED_ADMIN, SEED_PLAYERS, seedIfEmpty } from '../src/db/seed.js';
import { createTestDb } from './helpers/db.js';

const T0 = new Date('2026-12-10T12:00:00.000Z');

describe('seed', () => {
  const clock = new FakeClock(T0);
  let db: Db;

  beforeAll(async () => {
    db = await createTestDb(clock);
  });

  afterAll(async () => {
    await db.end();
  });

  it('seeds an empty database once and skips afterwards', async () => {
    expect(await seedIfEmpty(db, clock)).toBe(true);
    expect(await seedIfEmpty(db, clock)).toBe(false);
    const { rows } = await db.query<{ count: string }>('SELECT count(*) FROM offers');
    expect(Number(rows[0]!.count)).toBe(41);
  });

  it('covers 2 games and all 3 categories in each game', async () => {
    const { rows } = await db.query<{ game_id: string; categories: string[] }>(
      `SELECT game_id, array_agg(DISTINCT category ORDER BY category) AS categories
       FROM offers GROUP BY game_id ORDER BY game_id`,
    );
    expect(rows).toHaveLength(2);
    for (const row of rows) expect(row.categories).toEqual(['bundle', 'currency_pack', 'skin']);
  });

  it('times drops relative to the seed clock: some live, some opening within 15 minutes', async () => {
    const { rows } = await db.query<{ live: string; soon: string }>(
      `SELECT count(*) FILTER (WHERE opens_at <= $1) AS live,
              count(*) FILTER (WHERE opens_at > $1 AND opens_at <= $2) AS soon
       FROM offers`,
      [T0, new Date(T0.getTime() + 15 * 60_000)],
    );
    expect(Number(rows[0]!.live)).toBeGreaterThan(0);
    expect(Number(rows[0]!.soon)).toBeGreaterThan(0);
  });

  it('gives every skin and bundle an image, currency packs none, and every game a cover', async () => {
    const offers = await db.query<{ category: string; image_url: string | null }>('SELECT category, image_url FROM offers');
    for (const o of offers.rows) {
      if (o.category === 'currency_pack') expect(o.image_url).toBeNull();
      else expect(o.image_url).toMatch(/^\/images\/offers\/[a-z-]+\/[a-z0-9-]+\.jpg$/);
    }
    const games = await db.query<{ id: string; cover_url: string; logo_url: string; backdrop_url: string; coin_url: string }>(
      'SELECT id, cover_url, logo_url, backdrop_url, coin_url FROM games',
    );
    for (const g of games.rows) {
      expect(g).toMatchObject({
        cover_url: `/images/games/${g.id}-tile.jpg`,
        logo_url: `/images/games/${g.id}-logo.svg`,
        backdrop_url: `/images/games/${g.id}-backdrop.jpg`,
        coin_url: `/images/games/${g.id}-coin.svg`,
      });
    }
  });

  it('every currency pack has its coin amount (matching its name); 3 bundles per game carry bonus coins', async () => {
    const packs = await db.query<{ name: string; coins: number }>(
      `SELECT name, coins FROM offers WHERE category = 'currency_pack'`,
    );
    expect(packs.rows).toHaveLength(10);
    for (const p of packs.rows) expect(p.name.startsWith(`${p.coins} `)).toBe(true);
    const bonus = await db.query<{ game_id: string; n: number }>(
      `SELECT game_id, count(*)::int AS n FROM offers WHERE category = 'bundle' AND coins IS NOT NULL GROUP BY game_id`,
    );
    expect(bonus.rows.map((r) => r.n)).toEqual([3, 3]);
  });

  it('has exactly one live single-unit offer for the sold-out / refund demo', async () => {
    const { rows } = await db.query<{ name: string }>(
      `SELECT name FROM offers WHERE stock = 1 AND opens_at <= $1`,
      [T0],
    );
    expect(rows).toEqual([{ name: 'Porsche 911 901' }]);
  });

  it('starts every offer with nothing reserved or sold', async () => {
    const { rows } = await db.query<{ count: string }>('SELECT count(*) FROM offers WHERE reserved <> 0 OR sold <> 0');
    expect(Number(rows[0]!.count)).toBe(0);
  });

  it('creates the two test players and one admin, with working passwords and the right roles', async () => {
    const { rows } = await db.query<{ username: string; password_hash: string; role: string }>(
      'SELECT username, password_hash, role FROM players ORDER BY username',
    );
    expect(rows.map((r) => [r.username, r.role])).toEqual([
      ['admin', 'admin'],
      ['alice', 'player'],
      ['bob', 'player'],
    ]);
    for (const p of [...SEED_PLAYERS, SEED_ADMIN]) {
      const row = rows.find((r) => r.username === p.username)!;
      expect(await verifyPassword(p.password, row.password_hash)).toBe(true);
    }
  });
});
