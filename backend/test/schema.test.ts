import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../src/clock.js';
import { migrate } from '../src/db/migrate.js';
import type { Db } from '../src/db/pool.js';
import { createTestDb } from './helpers/db.js';

const T0 = new Date('2026-12-10T12:00:00.000Z');

describe('schema constraints (second line of defense)', () => {
  const clock = new FakeClock(T0);
  let db: Db;
  let offerId: string;
  let playerId: string;

  beforeAll(async () => {
    db = await createTestDb(clock);
    await db.query(
      `INSERT INTO games (id, name, cover_url, logo_url, backdrop_url, coin_url)
       VALUES ('g', 'Game', '/images/games/g-tile.jpg', '/images/games/g-logo.svg',
               '/images/games/g-backdrop.jpg', '/images/games/g-coin.svg')`,
    );
    const p = await db.query<{ id: string }>(
      `INSERT INTO players (username, display_name, password_hash, created_at)
       VALUES ('p', 'P', 'x', $1) RETURNING id`,
      [T0],
    );
    playerId = p.rows[0]!.id;
  });

  beforeEach(async () => {
    await db.query('TRUNCATE orders, webhook_events, payments, reservations, offers CASCADE');
    const o = await db.query<{ id: string }>(
      `INSERT INTO offers (game_id, name, category, price_cents, image_url, opens_at, stock, created_at)
       VALUES ('g', 'Offer', 'skin', 100, '/images/offers/g/car.jpg', $1, 10, $1) RETURNING id`,
      [T0],
    );
    offerId = o.rows[0]!.id;
  });

  afterAll(async () => {
    await db.end();
  });

  it('re-running migrations applies nothing', async () => {
    expect(await migrate(db, clock)).toEqual([]);
  });

  it('allows sold + reserved == stock', async () => {
    await expect(db.query('UPDATE offers SET reserved = 4, sold = 6 WHERE id = $1', [offerId])).resolves.toBeDefined();
  });

  it('rejects sold + reserved > stock', async () => {
    await expect(db.query('UPDATE offers SET reserved = 5, sold = 6 WHERE id = $1', [offerId])).rejects.toThrow(
      /offers_no_oversell/,
    );
  });

  it('rejects negative reserved, sold and stock', async () => {
    await expect(db.query('UPDATE offers SET reserved = -1 WHERE id = $1', [offerId])).rejects.toThrow(/check/);
    await expect(db.query('UPDATE offers SET sold = -1 WHERE id = $1', [offerId])).rejects.toThrow(/check/);
    await expect(db.query('UPDATE offers SET stock = -1 WHERE id = $1', [offerId])).rejects.toThrow(/check/);
  });

  it('rejects lowering stock below sold + reserved', async () => {
    await db.query('UPDATE offers SET reserved = 3, sold = 3 WHERE id = $1', [offerId]);
    await expect(db.query('UPDATE offers SET stock = 5 WHERE id = $1', [offerId])).rejects.toThrow(
      /offers_no_oversell/,
    );
  });

  it('requires art for skins and bundles, but not for currency packs', async () => {
    const insert = (category: string, imageUrl: string | null) =>
      db.query(
        `INSERT INTO offers (game_id, name, category, price_cents, image_url, opens_at, stock, coins, created_at)
         VALUES ('g', 'X', $1, 100, $2, $3, 1, $4, $3)`,
        [category, imageUrl, T0, category === 'currency_pack' ? 100 : null],
      );
    await expect(insert('skin', null)).rejects.toThrow(/offers_art_required/);
    await expect(insert('bundle', null)).rejects.toThrow(/offers_art_required/);
    await expect(insert('currency_pack', null)).resolves.toBeDefined();
  });

  it('accepts only same-origin static image paths', async () => {
    const insert = (imageUrl: string) =>
      db.query(
        `INSERT INTO offers (game_id, name, category, price_cents, image_url, opens_at, stock, created_at)
         VALUES ('g', 'X', 'skin', 100, $1, $2, 1, $2)`,
        [imageUrl, T0],
      );
    for (const bad of [
      'javascript:alert(1)',
      'https://evil.example/x.jpg',
      '//evil.example/x.jpg',
      '/images/../secret.jpg',
      '/images/x.svg',
    ]) {
      await expect(insert(bad)).rejects.toThrow(/check/);
    }
    await expect(insert('/images/offers/g/ok-car_1.webp')).resolves.toBeDefined();
  });

  it('coins: required for currency packs, optional for bundles, forbidden for skins', async () => {
    const insert = (category: string, coins: number | null) =>
      db.query(
        `INSERT INTO offers (game_id, name, category, price_cents, image_url, opens_at, stock, coins, created_at)
         VALUES ('g', 'X', $1, 100, $2, $3, 1, $4, $3)`,
        [category, category === 'currency_pack' ? null : '/images/offers/g/x.jpg', T0, coins],
      );
    await expect(insert('currency_pack', null)).rejects.toThrow(/offers_coins_by_category/);
    await expect(insert('currency_pack', 0)).rejects.toThrow(/check/);
    await expect(insert('currency_pack', 1200)).resolves.toBeDefined();
    await expect(insert('bundle', null)).resolves.toBeDefined();
    await expect(insert('bundle', 500)).resolves.toBeDefined();
    await expect(insert('skin', 100)).rejects.toThrow(/offers_coins_by_category/);
    await expect(insert('skin', null)).resolves.toBeDefined();
  });

  it('game art: SVG only for logo and coin, never for the cover or backdrop', async () => {
    const insert = (cover: string, logo: string) =>
      db.query(
        `INSERT INTO games (id, name, cover_url, logo_url, backdrop_url, coin_url)
         VALUES ($1, $1, $2, $3, '/images/games/z-backdrop.jpg', '/images/games/z-coin.svg')`,
        [`z${Math.random().toString(36).slice(2, 8)}`, cover, logo],
      );
    await expect(insert('/images/games/z-tile.svg', '/images/games/z-logo.svg')).rejects.toThrow(/check/);
    await expect(insert('/images/games/z-tile.jpg', '/images/games/z-logo.png')).rejects.toThrow(/games_logo_url_check/);
    await expect(insert('/images/games/z-tile.jpg', 'https://evil.example/x.svg')).rejects.toThrow(/check/);
    await expect(insert('/images/games/z-tile.jpg', '/images/games/z-logo.svg')).resolves.toBeDefined();
  });

  it('rejects a reservation quantity outside 1-3', async () => {
    const insert = (qty: number) =>
      db.query(
        `INSERT INTO reservations (offer_id, player_id, quantity, status, created_at, expires_at)
         VALUES ($1, $2, $3, 'active', $4, $5)`,
        [offerId, playerId, qty, T0, new Date(T0.getTime() + 300_000)],
      );
    await expect(insert(0)).rejects.toThrow(/check/);
    await expect(insert(4)).rejects.toThrow(/check/);
    await expect(insert(3)).resolves.toBeDefined();
  });

  it('allows at most one order per reservation and per payment', async () => {
    const r = await db.query<{ id: string }>(
      `INSERT INTO reservations (offer_id, player_id, quantity, status, created_at, expires_at, closed_at)
       VALUES ($1, $2, 1, 'completed', $3, $4, $3) RETURNING id`,
      [offerId, playerId, T0, new Date(T0.getTime() + 300_000)],
    );
    const pay = await db.query<{ id: string }>(
      `INSERT INTO payments (reservation_id, player_id, amount_cents, status, created_at, updated_at)
       VALUES ($1, $2, 100, 'succeeded', $3, $3) RETURNING id`,
      [r.rows[0]!.id, playerId, T0],
    );
    const insertOrder = () =>
      db.query(
        `INSERT INTO orders (player_id, offer_id, reservation_id, payment_id, quantity, amount_cents, status, created_at)
         VALUES ($1, $2, $3, $4, 1, 100, 'confirmed', $5)`,
        [playerId, offerId, r.rows[0]!.id, pay.rows[0]!.id, T0],
      );
    await insertOrder();
    await expect(insertOrder()).rejects.toThrow(/duplicate key/);
  });
});
