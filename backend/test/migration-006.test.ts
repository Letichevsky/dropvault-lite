/**
 * Migration 006 on a database that already has data from before it (a volume created
 * before this migration existed): it must backfill game art and pack amounts, not fail.
 */
import { readdir, readFile } from 'node:fs/promises';
import { afterAll, describe, expect, it } from 'vitest';
import { FakeClock } from '../src/clock.js';
import { migrate } from '../src/db/migrate.js';
import { createPool, type Db } from '../src/db/pool.js';
import { testDatabaseUrl } from './helpers/db.js';

const T0 = new Date('2026-12-10T12:00:00.000Z');
const DIR = new URL('../migrations/', import.meta.url);

describe('migration 006 on existing data', () => {
  let db: Db;

  afterAll(async () => {
    await db?.end();
  });

  it('backfills game art and currency pack amounts, and leaves bundles and cars empty', async () => {
    db = createPool(testDatabaseUrl());
    await db.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');

    // Bring the schema to the state before 006, exactly as migrate() would record it.
    await db.query('CREATE TABLE schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL)');
    const files = (await readdir(DIR)).filter((f) => f.endsWith('.sql')).sort();
    for (const f of files.filter((f) => f < '006')) {
      await db.query(await readFile(new URL(f, DIR), 'utf8'));
      await db.query('INSERT INTO schema_migrations VALUES ($1, $2)', [f, T0]);
    }

    // Data as the old seed wrote it.
    await db.query(`INSERT INTO games (id, name, cover_url) VALUES ('street-kings', 'Street Kings', '/images/games/street-kings-cover.jpg')`);
    await db.query(
      `INSERT INTO offers (game_id, name, category, price_cents, image_url, opens_at, stock, created_at) VALUES
         ('street-kings', '1200 Nitro Coins', 'currency_pack', 499, NULL, $1, 10, $1),
         ('street-kings', 'BMW X5 Line-up', 'bundle', 4499, '/images/offers/street-kings/bmw-x5-lineup.jpg', $1, 10, $1),
         ('street-kings', 'BMW M3 E46', 'skin', 1499, '/images/offers/street-kings/bmw-m3-e46.jpg', $1, 10, $1)`,
      [T0],
    );

    expect(await migrate(db, new FakeClock(T0))).toEqual(files.filter((f) => f >= '006'));

    const game = await db.query('SELECT cover_url, logo_url, backdrop_url, coin_url FROM games');
    expect(game.rows[0]).toEqual({
      cover_url: '/images/games/street-kings-tile.jpg',
      logo_url: '/images/games/street-kings-logo.svg',
      backdrop_url: '/images/games/street-kings-backdrop.jpg',
      coin_url: '/images/games/street-kings-coin.svg',
    });
    const offers = await db.query('SELECT name, coins FROM offers ORDER BY name');
    expect(offers.rows).toEqual([
      { name: '1200 Nitro Coins', coins: 1200 },
      { name: 'BMW M3 E46', coins: null },
      { name: 'BMW X5 Line-up', coins: null },
    ]);
  });
});
