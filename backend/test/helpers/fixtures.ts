import type { Db } from '../../src/db/pool.js';

export const TEST_GAME_ID = 'test-game';

export async function createGame(db: Db): Promise<void> {
  await db.query(
    `INSERT INTO games (id, name, cover_url) VALUES ($1, 'Test Game', '/images/games/test-cover.jpg')
     ON CONFLICT (id) DO NOTHING`,
    [TEST_GAME_ID],
  );
}

export async function createOffer(
  db: Db,
  opts: { stock: number; opensAt: Date; now: Date; name?: string },
): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO offers (game_id, name, category, price_cents, opens_at, stock, created_at)
     VALUES ($1, $2, 'currency_pack', 999, $3, $4, $5) RETURNING id`,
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
