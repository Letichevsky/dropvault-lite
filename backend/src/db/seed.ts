import { hashPassword } from '../auth/password.js';
import type { Clock } from '../clock.js';
import type { PoolClient } from 'pg';
import type { Db } from './pool.js';

type Category = 'currency_pack' | 'skin' | 'bundle';

export const SEED_GAMES = [
  { id: 'starfall-legends', name: 'Starfall Legends' },
  { id: 'mythic-raiders', name: 'Mythic Raiders' },
] as const;

/** Test logins, documented in the README. */
export const SEED_PLAYERS = [
  { username: 'alice', displayName: 'Alice', password: 'alice-pass' },
  { username: 'bob', displayName: 'Bob', password: 'bob-pass' },
] as const;

interface SeedOffer {
  gameId: (typeof SEED_GAMES)[number]['id'];
  name: string;
  category: Category;
  priceCents: number;
  stock: number;
  /** Opening time relative to seed time, in minutes. Negative = already open. */
  opensInMinutes: number;
}

const H = 60;
const D = 24 * H;

// Deterministic data (no randomness) so every fresh start looks the same.
// Opening times are relative to the moment of seeding: some drops are already live,
// several open 2-15 minutes after startup (demo), the rest are spread over the week
// so the date range filter has something to show.
export const SEED_OFFERS: readonly SeedOffer[] = [
  // Starfall Legends
  { gameId: 'starfall-legends', name: 'Stardust Pouch', category: 'currency_pack', priceCents: 199, stock: 500, opensInMinutes: -3 * D },
  { gameId: 'starfall-legends', name: 'Stardust Chest', category: 'currency_pack', priceCents: 499, stock: 300, opensInMinutes: -1 * D },
  { gameId: 'starfall-legends', name: 'Stardust Vault', category: 'currency_pack', priceCents: 999, stock: 150, opensInMinutes: -6 * H },
  { gameId: 'starfall-legends', name: 'Nebula Hoard', category: 'currency_pack', priceCents: 1999, stock: 60, opensInMinutes: 3 },
  { gameId: 'starfall-legends', name: 'Starlight Coins x100', category: 'currency_pack', priceCents: 99, stock: 1000, opensInMinutes: -10 },
  { gameId: 'starfall-legends', name: 'Starlight Coins x1200', category: 'currency_pack', priceCents: 999, stock: 200, opensInMinutes: 10 },
  { gameId: 'starfall-legends', name: 'Gravity Gem Pack', category: 'currency_pack', priceCents: 2999, stock: 20, opensInMinutes: 15 },
  { gameId: 'starfall-legends', name: 'Comet Rider Skin', category: 'skin', priceCents: 799, stock: 40, opensInMinutes: -2 * H },
  { gameId: 'starfall-legends', name: 'Void Walker Skin', category: 'skin', priceCents: 1299, stock: 20, opensInMinutes: -30 },
  { gameId: 'starfall-legends', name: 'Solar Knight Skin', category: 'skin', priceCents: 1499, stock: 25, opensInMinutes: 5 },
  { gameId: 'starfall-legends', name: 'Aurora Wings Skin', category: 'skin', priceCents: 999, stock: 15, opensInMinutes: 1 * H },
  { gameId: 'starfall-legends', name: 'Eclipse Armor Skin', category: 'skin', priceCents: 2499, stock: 10, opensInMinutes: 1 * D },
  { gameId: 'starfall-legends', name: 'Meteor Trail Skin', category: 'skin', priceCents: 599, stock: 50, opensInMinutes: -12 * H },
  { gameId: 'starfall-legends', name: 'Quasar Blade Skin', category: 'skin', priceCents: 1799, stock: 8, opensInMinutes: 3 * H },
  { gameId: 'starfall-legends', name: 'Pilot Starter Bundle', category: 'bundle', priceCents: 999, stock: 100, opensInMinutes: -2 * D },
  { gameId: 'starfall-legends', name: 'Galaxy Explorer Bundle', category: 'bundle', priceCents: 2999, stock: 30, opensInMinutes: -1 * H },
  { gameId: 'starfall-legends', name: 'Supernova Bundle', category: 'bundle', priceCents: 4999, stock: 12, opensInMinutes: 2 },
  { gameId: 'starfall-legends', name: 'Black Hole Bundle', category: 'bundle', priceCents: 7999, stock: 5, opensInMinutes: 2 * D },
  { gameId: 'starfall-legends', name: 'Cosmic Weekend Bundle', category: 'bundle', priceCents: 1999, stock: 40, opensInMinutes: 3 * D },
  { gameId: 'starfall-legends', name: 'Orbit Pass Bundle', category: 'bundle', priceCents: 1499, stock: 75, opensInMinutes: -4 * H },
  // Mythic Raiders
  { gameId: 'mythic-raiders', name: 'Gold Coin Sack', category: 'currency_pack', priceCents: 199, stock: 500, opensInMinutes: -4 * D },
  { gameId: 'mythic-raiders', name: 'Gold Coin Chest', category: 'currency_pack', priceCents: 599, stock: 250, opensInMinutes: -1 * D },
  { gameId: 'mythic-raiders', name: 'Dragon Hoard', category: 'currency_pack', priceCents: 2499, stock: 30, opensInMinutes: 4 },
  { gameId: 'mythic-raiders', name: 'Ruby Shard Pack', category: 'currency_pack', priceCents: 899, stock: 120, opensInMinutes: -3 * H },
  { gameId: 'mythic-raiders', name: 'Ruby Crown Pack', category: 'currency_pack', priceCents: 3999, stock: 15, opensInMinutes: 6 * H },
  { gameId: 'mythic-raiders', name: 'Rune Stone x50', category: 'currency_pack', priceCents: 299, stock: 400, opensInMinutes: -20 },
  { gameId: 'mythic-raiders', name: 'Shadow Ranger Skin', category: 'skin', priceCents: 1199, stock: 35, opensInMinutes: -90 },
  { gameId: 'mythic-raiders', name: 'Frost Mage Skin', category: 'skin', priceCents: 1399, stock: 20, opensInMinutes: 8 },
  { gameId: 'mythic-raiders', name: 'Ember Paladin Skin', category: 'skin', priceCents: 1599, stock: 18, opensInMinutes: -5 },
  { gameId: 'mythic-raiders', name: 'Storm Valkyrie Skin', category: 'skin', priceCents: 1999, stock: 12, opensInMinutes: 2 * H },
  { gameId: 'mythic-raiders', name: 'Bone King Skin', category: 'skin', priceCents: 2999, stock: 6, opensInMinutes: 4 * D },
  { gameId: 'mythic-raiders', name: 'Forest Warden Skin', category: 'skin', priceCents: 699, stock: 60, opensInMinutes: -2 * D },
  { gameId: 'mythic-raiders', name: 'Abyss Hunter Skin', category: 'skin', priceCents: 2199, stock: 10, opensInMinutes: 12 },
  { gameId: 'mythic-raiders', name: 'Raider Starter Bundle', category: 'bundle', priceCents: 799, stock: 150, opensInMinutes: -5 * D },
  { gameId: 'mythic-raiders', name: 'Dungeon Delver Bundle', category: 'bundle', priceCents: 1999, stock: 45, opensInMinutes: -8 * H },
  { gameId: 'mythic-raiders', name: 'Legendary Loot Bundle', category: 'bundle', priceCents: 5999, stock: 10, opensInMinutes: 6 },
  { gameId: 'mythic-raiders', name: 'Warlord Bundle', category: 'bundle', priceCents: 8999, stock: 4, opensInMinutes: 1 * D },
  { gameId: 'mythic-raiders', name: 'Festival Feast Bundle', category: 'bundle', priceCents: 2499, stock: 50, opensInMinutes: 5 * D },
  { gameId: 'mythic-raiders', name: 'Guild Banner Bundle', category: 'bundle', priceCents: 1299, stock: 80, opensInMinutes: -45 },
  { gameId: 'mythic-raiders', name: 'Treasure Map Bundle', category: 'bundle', priceCents: 3499, stock: 20, opensInMinutes: 30 },
];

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
  const players = await Promise.all(
    SEED_PLAYERS.map(async (p) => ({ ...p, passwordHash: await hashPassword(p.password) })),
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
      `INSERT INTO games (id, name)
       SELECT * FROM unnest($1::text[], $2::text[])`,
      [SEED_GAMES.map((g) => g.id), SEED_GAMES.map((g) => g.name)],
    );
    await client.query(
      `INSERT INTO players (username, display_name, password_hash, created_at)
       SELECT u, d, h, $4 FROM unnest($1::text[], $2::text[], $3::text[]) AS t(u, d, h)`,
      [players.map((p) => p.username), players.map((p) => p.displayName), players.map((p) => p.passwordHash), now],
    );
    await client.query(
      `INSERT INTO offers (game_id, name, category, price_cents, opens_at, stock, created_at)
       SELECT g, n, c, p, o, s, $7
       FROM unnest($1::text[], $2::text[], $3::text[], $4::int[], $5::timestamptz[], $6::int[])
         AS t(g, n, c, p, o, s)`,
      [
        SEED_OFFERS.map((o) => o.gameId),
        SEED_OFFERS.map((o) => o.name),
        SEED_OFFERS.map((o) => o.category),
        SEED_OFFERS.map((o) => o.priceCents),
        SEED_OFFERS.map((o) => new Date(now.getTime() + o.opensInMinutes * 60_000)),
        SEED_OFFERS.map((o) => o.stock),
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
