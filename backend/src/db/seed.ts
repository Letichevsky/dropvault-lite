import { hashPassword } from '../auth/password.js';
import type { Clock } from '../clock.js';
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
 * Runs in one transaction; the table lock makes concurrent seeders wait and then skip.
 */
export async function seedIfEmpty(db: Db, clock: Clock): Promise<boolean> {
  const now = clock.now();
  // Hash outside the transaction: it is CPU work and needs no DB state.
  const players = await Promise.all(
    SEED_PLAYERS.map(async (p) => ({ ...p, passwordHash: await hashPassword(p.password) })),
  );

  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await client.query('LOCK TABLE games IN EXCLUSIVE MODE');
    const { rows } = await client.query<{ count: string }>('SELECT count(*) FROM games');
    if (Number(rows[0]?.count) > 0) {
      await client.query('ROLLBACK');
      return false;
    }

    for (const g of SEED_GAMES) {
      await client.query('INSERT INTO games (id, name) VALUES ($1, $2)', [g.id, g.name]);
    }
    for (const p of players) {
      await client.query(
        `INSERT INTO players (username, display_name, password_hash, created_at)
         VALUES ($1, $2, $3, $4)`,
        [p.username, p.displayName, p.passwordHash, now],
      );
    }
    for (const o of SEED_OFFERS) {
      const opensAt = new Date(now.getTime() + o.opensInMinutes * 60_000);
      await client.query(
        `INSERT INTO offers (game_id, name, category, price_cents, opens_at, stock, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [o.gameId, o.name, o.category, o.priceCents, opensAt, o.stock, now],
      );
    }
    await client.query('COMMIT');
    return true;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
