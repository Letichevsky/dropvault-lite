import type { Clock } from '../clock.js';
import type { Db } from '../db/pool.js';
import { withTransaction } from '../db/tx.js';
import type { Category } from '../offers/queries.js';

/*
 * Minimal admin: create a drop, list orders. No editing, no deleting (not a back office).
 * Access is checked by the route (role from the session, on the server); this module trusts
 * that the caller is an admin and validates the drop itself.
 */

export type AdminErrorCode = 'UNKNOWN_GAME' | 'IMAGE_NOT_ALLOWED';

export class AdminError extends Error {
  constructor(readonly code: AdminErrorCode) {
    super(code);
    this.name = 'AdminError';
  }
}

export interface GameImages {
  gameId: string;
  images: Array<{ url: string; usedBy: string }>;
}

/**
 * Images an admin can pick, per game. There are no uploads: the backend cannot see the
 * frontend's files, so the allowed set is the art already used by that game's offers - every
 * one of those files is known to exist and to belong to the game.
 */
export async function listGameImages(db: Db): Promise<GameImages[]> {
  const { rows } = await db.query<{ game_id: string; image_url: string; used_by: string }>(
    `SELECT DISTINCT ON (game_id, image_url) game_id, image_url, name AS used_by
       FROM offers
      WHERE image_url IS NOT NULL
      ORDER BY game_id, image_url, created_at`,
  );
  const byGame = new Map<string, GameImages>();
  for (const r of rows) {
    const g = byGame.get(r.game_id) ?? { gameId: r.game_id, images: [] };
    g.images.push({ url: r.image_url, usedBy: r.used_by });
    byGame.set(r.game_id, g);
  }
  return [...byGame.values()];
}

export interface NewDrop {
  gameId: string;
  name: string;
  category: Category;
  priceCents: number;
  stock: number;
  opensAt: Date;
  /** Required for cars and bundles; must be null for coin packs. */
  imageUrl: string | null;
  /** Required for coin packs, optional bonus for bundles, null for cars. */
  coins: number | null;
}

export interface CreatedDrop extends NewDrop {
  id: string;
  createdAt: Date;
}

/**
 * Creates a drop. The category rules (image, coins) are validated by the route and enforced
 * again by the schema's CHECK constraints; here the image must be one of that game's files.
 * The insert fires `offer_created`, so players see the new drop live after commit.
 */
export async function createDrop(
  deps: { db: Db; clock: Clock },
  adminId: string,
  drop: NewDrop,
): Promise<CreatedDrop> {
  const now = deps.clock.now();
  return withTransaction(deps.db, async (tx) => {
    const game = await tx.query('SELECT 1 FROM games WHERE id = $1', [drop.gameId]);
    if (game.rowCount === 0) throw new AdminError('UNKNOWN_GAME');

    if (drop.imageUrl !== null) {
      const allowed = await tx.query('SELECT 1 FROM offers WHERE game_id = $1 AND image_url = $2 LIMIT 1', [
        drop.gameId,
        drop.imageUrl,
      ]);
      if (allowed.rowCount === 0) throw new AdminError('IMAGE_NOT_ALLOWED');
    }

    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO offers (game_id, name, category, price_cents, image_url, opens_at, stock, coins, created_at, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       RETURNING id`,
      [drop.gameId, drop.name, drop.category, drop.priceCents, drop.imageUrl, drop.opensAt, drop.stock, drop.coins, now, adminId],
    );
    return { ...drop, id: rows[0]!.id, createdAt: now };
  });
}

export interface AdminOrder {
  id: string;
  playerUsername: string;
  playerName: string;
  offerName: string;
  gameName: string;
  quantity: number;
  amountCents: number;
  status: 'confirmed' | 'refund_required';
  createdAt: Date;
}

/** All orders of all players, newest first, keyset-paginated; optionally one status only. */
export async function listAllOrders(
  db: Db,
  input: { limit: number; after: { createdAt: Date; id: string } | null; status: AdminOrder['status'] | null },
): Promise<{ orders: AdminOrder[]; hasMore: boolean }> {
  const { rows } = await db.query<{
    id: string;
    username: string;
    display_name: string;
    offer_name: string;
    game_name: string;
    quantity: number;
    amount_cents: number;
    status: AdminOrder['status'];
    created_at: Date;
  }>(
    `SELECT o.id, p.username, p.display_name, f.name AS offer_name, g.name AS game_name,
            o.quantity, o.amount_cents, o.status, o.created_at
       FROM orders o
       JOIN players p ON p.id = o.player_id
       JOIN offers f ON f.id = o.offer_id
       JOIN games g ON g.id = f.game_id
      WHERE ($1::timestamptz IS NULL OR (o.created_at, o.id) < ($1, $2::uuid))
        AND ($3::text IS NULL OR o.status = $3)
      ORDER BY o.created_at DESC, o.id DESC
      LIMIT $4`,
    [input.after?.createdAt ?? null, input.after?.id ?? null, input.status, input.limit + 1],
  );
  return {
    orders: rows.slice(0, input.limit).map((r) => ({
      id: r.id,
      playerUsername: r.username,
      playerName: r.display_name,
      offerName: r.offer_name,
      gameName: r.game_name,
      quantity: r.quantity,
      amountCents: r.amount_cents,
      status: r.status,
      createdAt: r.created_at,
    })),
    hasMore: rows.length > input.limit,
  };
}
