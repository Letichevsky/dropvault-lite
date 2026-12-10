import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { AdminError, createDrop, listAllOrders, listGameImages } from '../admin/service.js';
import { assetUrl } from '../assets.js';
import type { Clock } from '../clock.js';
import type { Config } from '../config.js';
import type { Db } from '../db/pool.js';
import { isUuid } from '../validation.js';
import { currentPlayer, requirePlayer } from './session.js';

/*
 * Admin routes. Same session cookie, login throttling and CSRF guard as everything else;
 * on top, the role is checked on the server for every request (the client only uses it to
 * show the admin page). Not logged in: 401. Logged in but not an admin: 403.
 */

const IMAGE_PATH = /^\/images\/offers\/[a-z0-9-]+\/[a-z0-9-]+\.(jpg|png|webp)$/;

const newDropBody = z
  .object({
    gameId: z.string().regex(/^[a-z0-9-]{1,64}$/),
    name: z.string().trim().min(1, 'Enter a name.').max(80, 'At most 80 characters.'),
    category: z.enum(['currency_pack', 'skin', 'bundle']),
    priceCents: z.number().int().min(1, 'The price must be above zero.').max(1_000_000, 'At most $10,000.'),
    stock: z.number().int().min(1, 'At least 1 unit.').max(100_000, 'At most 100,000 units.'),
    opensAt: z.iso.datetime({ offset: true }),
    imageUrl: z.string().regex(IMAGE_PATH).nullable(),
    coins: z.number().int().min(1).max(1_000_000).nullable(),
  })
  // The same rules as the schema's CHECK constraints, with readable messages.
  .superRefine((d, ctx) => {
    if (d.category === 'currency_pack') {
      if (d.coins === null) ctx.addIssue({ code: 'custom', path: ['coins'], message: 'A coin pack needs its number of coins.' });
      if (d.imageUrl !== null) ctx.addIssue({ code: 'custom', path: ['imageUrl'], message: 'Coin packs use the game coin, not an image.' });
    } else {
      if (d.imageUrl === null) ctx.addIssue({ code: 'custom', path: ['imageUrl'], message: 'Pick an image.' });
      if (d.category === 'skin' && d.coins !== null) {
        ctx.addIssue({ code: 'custom', path: ['coins'], message: 'A single car has no coins.' });
      }
    }
  });

const ordersQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().max(200).optional(),
  status: z.enum(['confirmed', 'refund_required']).optional(),
});

const encodeCursor = (createdAt: Date, id: string) => Buffer.from(`${createdAt.toISOString()}|${id}`).toString('base64url');
function decodeCursor(cursor: string): { createdAt: Date; id: string } | null {
  const [iso, id] = Buffer.from(cursor, 'base64url').toString('utf8').split('|');
  const createdAt = new Date(iso ?? '');
  if (Number.isNaN(createdAt.getTime()) || !id || !isUuid(id)) return null;
  return { createdAt, id };
}

export function registerAdminRoutes(app: FastifyInstance, deps: { db: Db; clock: Clock; config: Config }): void {
  const { db, clock, config } = deps;
  const authenticate = requirePlayer(deps);
  const requireAdmin = async (request: FastifyRequest, reply: FastifyReply) => {
    await authenticate(request, reply);
    if (reply.sent) return;
    if (currentPlayer(request).role !== 'admin') {
      request.log.warn({ playerId: currentPlayer(request).id, url: request.url }, 'admin route refused: not an admin');
      return reply.code(403).send({ error: 'FORBIDDEN' });
    }
  };
  const admin = { preHandler: requireAdmin };

  app.get('/api/admin/images', admin, async () => ({
    games: (await listGameImages(db)).map((g) => ({
      gameId: g.gameId,
      images: g.images.map((i) => ({ url: assetUrl(config.assetsBaseUrl, i.url), path: i.url, usedBy: i.usedBy })),
    })),
  }));

  app.post('/api/admin/offers', { ...admin, bodyLimit: 8 * 1024 }, async (request, reply) => {
    const parsed = newDropBody.safeParse(request.body);
    if (!parsed.success) {
      const issues = parsed.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message }));
      return reply.code(400).send({ error: 'INVALID_DROP', issues });
    }
    const d = parsed.data;
    try {
      const created = await createDrop({ db, clock }, currentPlayer(request).id, { ...d, opensAt: new Date(d.opensAt) });
      request.log.info({ offerId: created.id, adminId: currentPlayer(request).id }, 'drop created');
      return reply.code(201).send({ offer: created });
    } catch (err) {
      if (err instanceof AdminError) {
        const field = err.code === 'UNKNOWN_GAME' ? 'gameId' : 'imageUrl';
        const message = err.code === 'UNKNOWN_GAME' ? 'Unknown game.' : 'Pick one of this game’s images.';
        return reply.code(400).send({ error: 'INVALID_DROP', issues: [{ field, message }] });
      }
      throw err;
    }
  });

  app.get('/api/admin/orders', admin, async (request, reply) => {
    const q = ordersQuery.safeParse(request.query);
    if (!q.success) return reply.code(400).send({ error: 'INVALID_QUERY' });
    const after = q.data.cursor ? decodeCursor(q.data.cursor) : null;
    if (q.data.cursor && !after) return reply.code(400).send({ error: 'INVALID_CURSOR' });
    const page = await listAllOrders(db, { limit: q.data.limit, after, status: q.data.status ?? null });
    const last = page.orders[page.orders.length - 1];
    return {
      orders: page.orders,
      nextCursor: page.hasMore && last ? encodeCursor(last.createdAt, last.id) : null,
    };
  });
}
