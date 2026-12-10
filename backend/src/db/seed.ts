import { hashPassword } from '../auth/password.js';
import type { Clock } from '../clock.js';
import type { PoolClient } from 'pg';
import type { Db } from './pool.js';

type Category = 'currency_pack' | 'skin' | 'bundle';

// Game names and art come from the project's bundled art set; only the images
// used here are copied into frontend/public/images and served as static files.
export const SEED_GAMES = [
  { id: 'street-kings', name: 'Street Kings' },
  { id: 'legends-garage', name: 'Legends Garage' },
] as const;

/** Bundled art for a game (frontend/public/images/games), by naming convention. */
export function gameArt(id: string) {
  return {
    coverUrl: `/images/games/${id}-tile.jpg`,
    logoUrl: `/images/games/${id}-logo.svg`,
    backdropUrl: `/images/games/${id}-backdrop.jpg`,
    coinUrl: `/images/games/${id}-coin.svg`,
  };
}

type GameId = (typeof SEED_GAMES)[number]['id'];

/** Test logins, documented in the README. */
export const SEED_PLAYERS = [
  { username: 'alice', displayName: 'Alice', password: 'alice-pass' },
  { username: 'bob', displayName: 'Bob', password: 'bob-pass' },
] as const;

/** The admin account for the admin page (README). Not one of the two players. */
export const SEED_ADMIN = { username: 'admin', displayName: 'Admin', password: 'admin-pass' } as const;

interface SeedOffer {
  gameId: GameId;
  /** Make, model and generation live in the name: search is by name (brief 2.1). */
  name: string;
  category: Category;
  priceCents: number;
  stock: number;
  /** Opening time relative to seed time, in minutes. Negative = already open. */
  opensInMinutes: number;
  /** Art file id: single car = skin, line-up = bundle. Currency packs have no art. */
  art?: string;
  /** Currency pack: coins in the pack (required). Bundle: optional bonus coins. */
  coins?: number;
}

const H = 60;
const D = 24 * H;

// Deterministic data (no randomness) so every fresh start looks the same.
// Per game: 5 currency packs, 10 skins, 5 bundles (3 of them with bonus coins), plus one
// rare single-unit car in Legends Garage: 41 offers. Opening times are relative to the
// moment of seeding: 21 drops already live, 9 open 2-15 minutes after startup (demo),
// the rest over the next days so the date range filter has something to show.
// Rarer cars and line-ups cost more and have less stock.
export const SEED_OFFERS: readonly SeedOffer[] = [
  // Street Kings: modern BMW line-up
  { gameId: 'street-kings', name: '500 Nitro Coins', category: 'currency_pack', priceCents: 199, stock: 500, opensInMinutes: -3 * D, coins: 500 },
  { gameId: 'street-kings', name: '1200 Nitro Coins', category: 'currency_pack', priceCents: 499, stock: 300, opensInMinutes: -1 * D, coins: 1200 },
  { gameId: 'street-kings', name: '2500 Nitro Coins', category: 'currency_pack', priceCents: 999, stock: 150, opensInMinutes: -6 * H, coins: 2500 },
  { gameId: 'street-kings', name: '6500 Nitro Coins', category: 'currency_pack', priceCents: 1999, stock: 60, opensInMinutes: 3, coins: 6500 },
  { gameId: 'street-kings', name: '14000 Nitro Coins', category: 'currency_pack', priceCents: 3999, stock: 20, opensInMinutes: 15, coins: 14000 },
  { gameId: 'street-kings', name: 'BMW M3 E46', category: 'skin', priceCents: 1499, stock: 25, opensInMinutes: -30, art: 'bmw-m3-e46' },
  { gameId: 'street-kings', name: 'BMW M5 E39', category: 'skin', priceCents: 1799, stock: 20, opensInMinutes: 5, art: 'bmw-m5-e39' },
  { gameId: 'street-kings', name: 'BMW M4 F82', category: 'skin', priceCents: 1299, stock: 40, opensInMinutes: -2 * H, art: 'bmw-m4-f82' },
  { gameId: 'street-kings', name: 'BMW M2 G87', category: 'skin', priceCents: 1199, stock: 50, opensInMinutes: -12 * H, art: 'bmw-m2-g87' },
  { gameId: 'street-kings', name: 'BMW 3 Series E30', category: 'skin', priceCents: 999, stock: 60, opensInMinutes: -1 * H, art: 'bmw-3-series-e30' },
  { gameId: 'street-kings', name: 'BMW 7 Series G70', category: 'skin', priceCents: 2499, stock: 10, opensInMinutes: 1 * D, art: 'bmw-7-series-g70' },
  { gameId: 'street-kings', name: 'BMW X5 G05', category: 'skin', priceCents: 1499, stock: 30, opensInMinutes: 1 * H, art: 'bmw-x5-g05' },
  { gameId: 'street-kings', name: 'BMW i7', category: 'skin', priceCents: 1999, stock: 15, opensInMinutes: 3 * H, art: 'bmw-i7' },
  { gameId: 'street-kings', name: 'BMW Z8 E52', category: 'skin', priceCents: 2999, stock: 8, opensInMinutes: 10, art: 'bmw-z8-e52' },
  { gameId: 'street-kings', name: 'BMW 8 Series E31', category: 'skin', priceCents: 2299, stock: 12, opensInMinutes: -10, art: 'bmw-8-series-e31' },
  { gameId: 'street-kings', name: 'BMW 3 Series Line-up', category: 'bundle', priceCents: 4999, stock: 12, opensInMinutes: 2, art: 'bmw-3-series-lineup', coins: 1000 },
  { gameId: 'street-kings', name: 'BMW 5 Series Line-up', category: 'bundle', priceCents: 4999, stock: 15, opensInMinutes: -2 * D, art: 'bmw-5-series-lineup', coins: 2500 },
  { gameId: 'street-kings', name: 'BMW 7 Series Line-up', category: 'bundle', priceCents: 6999, stock: 6, opensInMinutes: 2 * D, art: 'bmw-7-series-lineup' },
  { gameId: 'street-kings', name: 'BMW X5 Line-up', category: 'bundle', priceCents: 4499, stock: 20, opensInMinutes: -4 * H, art: 'bmw-x5-lineup', coins: 500 },
  { gameId: 'street-kings', name: 'BMW M2 Line-up', category: 'bundle', priceCents: 3999, stock: 30, opensInMinutes: 3 * D, art: 'bmw-m2-lineup' },
  // Legends Garage: collectible icons
  { gameId: 'legends-garage', name: '500 Garage Credits', category: 'currency_pack', priceCents: 199, stock: 500, opensInMinutes: -4 * D, coins: 500 },
  { gameId: 'legends-garage', name: '1200 Garage Credits', category: 'currency_pack', priceCents: 499, stock: 250, opensInMinutes: -1 * D, coins: 1200 },
  { gameId: 'legends-garage', name: '2500 Garage Credits', category: 'currency_pack', priceCents: 999, stock: 120, opensInMinutes: -3 * H, coins: 2500 },
  { gameId: 'legends-garage', name: '6500 Garage Credits', category: 'currency_pack', priceCents: 1999, stock: 40, opensInMinutes: 4, coins: 6500 },
  { gameId: 'legends-garage', name: '14000 Garage Credits', category: 'currency_pack', priceCents: 3999, stock: 15, opensInMinutes: 6 * H, coins: 14000 },
  { gameId: 'legends-garage', name: 'Porsche 911 930', category: 'skin', priceCents: 2499, stock: 12, opensInMinutes: -90, art: 'porsche-911-930' },
  { gameId: 'legends-garage', name: 'Porsche 911 993', category: 'skin', priceCents: 2299, stock: 15, opensInMinutes: 8, art: 'porsche-911-993' },
  { gameId: 'legends-garage', name: 'Porsche 911 992', category: 'skin', priceCents: 1999, stock: 25, opensInMinutes: -5, art: 'porsche-911-992' },
  { gameId: 'legends-garage', name: 'Mercedes-Benz SL W198', category: 'skin', priceCents: 3499, stock: 6, opensInMinutes: 4 * D, art: 'mercedes-benz-sl-w198' },
  { gameId: 'legends-garage', name: 'Mercedes-Benz SL R107', category: 'skin', priceCents: 1599, stock: 30, opensInMinutes: -2 * D, art: 'mercedes-benz-sl-r107' },
  { gameId: 'legends-garage', name: 'Nissan Skyline R32', category: 'skin', priceCents: 1799, stock: 20, opensInMinutes: 12, art: 'nissan-skyline-r32' },
  { gameId: 'legends-garage', name: 'Nissan Skyline R34', category: 'skin', priceCents: 2999, stock: 10, opensInMinutes: 2 * H, art: 'nissan-skyline-r34' },
  { gameId: 'legends-garage', name: 'Volkswagen Golf GTI Mk1', category: 'skin', priceCents: 999, stock: 60, opensInMinutes: -20, art: 'volkswagen-golf-gti-mk1' },
  { gameId: 'legends-garage', name: 'Volkswagen Golf GTI Mk2', category: 'skin', priceCents: 899, stock: 70, opensInMinutes: -8 * H, art: 'volkswagen-golf-gti-mk2' },
  // The rarest car: one unit, already live. Shows "sold out" and a payment that arrives after
  // a resale (refund_required) in the UI without touching the database (README, Demo tips).
  { gameId: 'legends-garage', name: 'Porsche 911 901', category: 'skin', priceCents: 4999, stock: 1, opensInMinutes: -2 * H, art: 'porsche-911-901' },
  { gameId: 'legends-garage', name: 'BMW M3 E30', category: 'skin', priceCents: 1999, stock: 18, opensInMinutes: 30, art: 'bmw-m3-e30' },
  { gameId: 'legends-garage', name: 'Porsche 911 Line-up', category: 'bundle', priceCents: 8999, stock: 4, opensInMinutes: 1 * D, art: 'porsche-911-lineup' },
  { gameId: 'legends-garage', name: 'Mercedes-Benz SL Line-up', category: 'bundle', priceCents: 7999, stock: 5, opensInMinutes: 5 * D, art: 'mercedes-benz-sl-lineup' },
  { gameId: 'legends-garage', name: 'Nissan Skyline Line-up', category: 'bundle', priceCents: 5999, stock: 10, opensInMinutes: 6, art: 'nissan-skyline-lineup', coins: 2500 },
  { gameId: 'legends-garage', name: 'Volkswagen Golf GTI Line-up', category: 'bundle', priceCents: 3999, stock: 40, opensInMinutes: -5 * D, art: 'volkswagen-golf-gti-lineup', coins: 500 },
  { gameId: 'legends-garage', name: 'BMW M3 Line-up', category: 'bundle', priceCents: 5999, stock: 20, opensInMinutes: -45, art: 'bmw-m3-lineup', coins: 1000 },
];

/** Root-relative URL of an offer's art, or null for currency packs. */
export function offerImageUrl(o: SeedOffer): string | null {
  return o.art ? `/images/offers/${o.gameId}/${o.art}.jpg` : null;
}

/**
 * Seeds games, players and offers if the database is empty. Returns true if it seeded.
 *
 * - Cheap EXISTS check first, so a normal restart does no hashing and no writes.
 * - Password hashing (scrypt, deliberately CPU-heavy) happens only when seeding, and
 *   outside the transaction so no lock is held during CPU work.
 * - Inside the transaction the table lock plus a re-check make concurrent seeders safe:
 *   the second one waits, sees data and skips.
 * - One INSERT per table via unnest(): 3 round trips instead of one per row.
 */
export async function seedIfEmpty(db: Db, clock: Clock): Promise<boolean> {
  if (await hasData(db)) return false;

  const now = clock.now();
  const accounts = [
    ...SEED_PLAYERS.map((p) => ({ ...p, role: 'player' as const })),
    { ...SEED_ADMIN, role: 'admin' as const },
  ];
  const players = await Promise.all(
    accounts.map(async (p) => ({ ...p, passwordHash: await hashPassword(p.password) })),
  );

  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await client.query('LOCK TABLE games IN EXCLUSIVE MODE');
    if (await hasData(client)) {
      await client.query('ROLLBACK');
      return false;
    }

    await client.query(
      `INSERT INTO games (id, name, cover_url, logo_url, backdrop_url, coin_url)
       SELECT * FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[])`,
      [
        SEED_GAMES.map((g) => g.id),
        SEED_GAMES.map((g) => g.name),
        SEED_GAMES.map((g) => gameArt(g.id).coverUrl),
        SEED_GAMES.map((g) => gameArt(g.id).logoUrl),
        SEED_GAMES.map((g) => gameArt(g.id).backdropUrl),
        SEED_GAMES.map((g) => gameArt(g.id).coinUrl),
      ],
    );
    await client.query(
      `INSERT INTO players (username, display_name, password_hash, role, created_at)
       SELECT u, d, h, r, $5 FROM unnest($1::text[], $2::text[], $3::text[], $4::text[]) AS t(u, d, h, r)`,
      [
        players.map((p) => p.username),
        players.map((p) => p.displayName),
        players.map((p) => p.passwordHash),
        players.map((p) => p.role),
        now,
      ],
    );
    await client.query(
      `INSERT INTO offers (game_id, name, category, price_cents, image_url, opens_at, stock, coins, created_at)
       SELECT g, n, c, p, i, o, s, k, $9
       FROM unnest($1::text[], $2::text[], $3::text[], $4::int[], $5::text[], $6::timestamptz[], $7::int[], $8::int[])
         AS t(g, n, c, p, i, o, s, k)`,
      [
        SEED_OFFERS.map((o) => o.gameId),
        SEED_OFFERS.map((o) => o.name),
        SEED_OFFERS.map((o) => o.category),
        SEED_OFFERS.map((o) => o.priceCents),
        SEED_OFFERS.map(offerImageUrl),
        SEED_OFFERS.map((o) => new Date(now.getTime() + o.opensInMinutes * 60_000)),
        SEED_OFFERS.map((o) => o.stock),
        SEED_OFFERS.map((o) => o.coins ?? null),
        now,
      ],
    );
    await client.query('COMMIT');
    return true;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function hasData(q: Db | PoolClient): Promise<boolean> {
  const { rows } = await q.query<{ exists: boolean }>('SELECT EXISTS (SELECT 1 FROM games) AS exists');
  return rows[0]?.exists === true;
}
