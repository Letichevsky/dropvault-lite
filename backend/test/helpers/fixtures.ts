import { randomBytes } from 'node:crypto';
import { hashPassword } from '../../src/auth/password.js';
import { hashToken } from '../../src/auth/sessions.js';
import type { Db } from '../../src/db/pool.js';

export const TEST_GAME_ID = 'test-game';

export async function createGame(db: Db): Promise<void> {
  await db.query(
    `INSERT INTO games (id, name, cover_url, logo_url, backdrop_url, coin_url)
     VALUES ($1, 'Test Game', '/images/games/test-tile.jpg', '/images/games/test-logo.svg',
             '/images/games/test-backdrop.jpg', '/images/games/test-coin.svg')
     ON CONFLICT (id) DO NOTHING`,
    [TEST_GAME_ID],
  );
}

export async function createOffer(
  db: Db,
  opts: { stock: number; opensAt: Date; now: Date; name?: string },
): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO offers (game_id, name, category, price_cents, opens_at, stock, coins, created_at)
     VALUES ($1, $2, 'currency_pack', 999, $3, $4, 100, $5) RETURNING id`,
    [TEST_GAME_ID, opts.name ?? 'Test Offer', opts.opensAt, opts.stock, opts.now],
  );
  return rows[0]!.id;
}

/** Creates `count` players in one statement and returns their ids. */
export async function createPlayers(db: Db, count: number, now: Date, prefix = 'player'): Promise<string[]> {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO players (username, display_name, password_hash, created_at)
     SELECT $1 || '-' || n, $1 || ' ' || n, 'not-a-real-hash', $3
       FROM generate_series(1, $2::int) AS n
     RETURNING id`,
    [prefix, count, now],
  );
  return rows.map((r) => r.id);
}

export async function offerCounters(db: Db, offerId: string): Promise<{ stock: number; reserved: number; sold: number }> {
  const { rows } = await db.query<{ stock: number; reserved: number; sold: number }>(
    'SELECT stock, reserved, sold FROM offers WHERE id = $1',
    [offerId],
  );
  return rows[0]!;
}

/** Row counts and statuses that a rejected webhook must leave untouched. */
export async function paymentSnapshot(db: Db): Promise<unknown> {
  const { rows } = await db.query(
    `SELECT (SELECT count(*)::int FROM webhook_events) AS events,
            (SELECT count(*)::int FROM orders) AS orders,
            (SELECT coalesce(json_agg(json_build_object('id', id, 'status', status) ORDER BY id), '[]') FROM payments) AS payments,
            (SELECT coalesce(json_agg(json_build_object('id', id, 'status', status) ORDER BY id), '[]') FROM reservations) AS reservations,
            (SELECT coalesce(json_agg(json_build_object('id', id, 'reserved', reserved, 'sold', sold) ORDER BY id), '[]') FROM offers) AS offers`,
  );
  return rows[0];
}

/**
 * Opens sessions for players directly in the database (no login, no scrypt), so tests can
 * act as hundreds of logged-in players quickly. Returns one raw token per player.
 */
export async function createSessions(db: Db, playerIds: string[], now: Date, ttlHours = 12): Promise<string[]> {
  const tokens = playerIds.map(() => randomBytes(32).toString('base64url'));
  await db.query(
    `INSERT INTO sessions (token_hash, player_id, created_at, expires_at)
     SELECT t, p, $3, $4 FROM unnest($1::text[], $2::uuid[]) AS x(t, p)`,
    [tokens.map(hashToken), playerIds, now, new Date(now.getTime() + ttlHours * 3_600_000)],
  );
  return tokens;
}

/** A player with a real password hash, for login tests. */
export async function createPlayerWithPassword(db: Db, username: string, password: string, now: Date): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO players (username, display_name, password_hash, created_at) VALUES ($1, $1, $2, $3) RETURNING id`,
    [username, await hashPassword(password), now],
  );
  return rows[0]!.id;
}
