import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { assetUrl } from '../assets.js';
import type { Clock } from '../clock.js';
import type { Config } from '../config.js';
import type { Db } from '../db/pool.js';
import { listGames, listOffers, type OfferCursor } from '../offers/queries.js';
import { isUuid } from '../validation.js';

/*
 * Public catalogue routes: browsing needs no login.
 * Small pages (default 12, max 30) for infinite scroll; keyset cursor, no OFFSET.
 */

export const OFFERS_PAGE_DEFAULT = 12;
export const OFFERS_PAGE_MAX = 30;

const emptyToUndefined = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v);

const offersQuery = z
  .object({
    q: z.preprocess(emptyToUndefined, z.string().trim().max(100).optional()),
    game: z.preprocess(emptyToUndefined, z.string().regex(/^[a-z0-9-]{1,64}$/).optional()),
    category: z.preprocess(emptyToUndefined, z.enum(['currency_pack', 'skin', 'bundle']).optional()),
    opensFrom: z.preprocess(emptyToUndefined, z.iso.datetime({ offset: true }).optional()),
    opensTo: z.preprocess(emptyToUndefined, z.iso.datetime({ offset: true }).optional()),
    live: z.enum(['true', 'false']).optional(),
    upcoming: z.enum(['true', 'false']).optional(),
    inStock: z.enum(['true', 'false']).optional(),
    limit: z.coerce.number().int().min(1).max(OFFERS_PAGE_MAX).default(OFFERS_PAGE_DEFAULT),
    cursor: z.string().max(300).optional(),
  })
  .refine((q) => !q.opensFrom || !q.opensTo || new Date(q.opensFrom) <= new Date(q.opensTo), {
    message: 'opensFrom must not be after opensTo',
    path: ['opensFrom'],
  })
  .refine((q) => !(q.live === 'true' && q.upcoming === 'true'), {
    message: 'live and upcoming exclude each other',
    path: ['upcoming'],
  });

// The cursor is opaque to the client: base64url JSON. It only steers pagination, so a
// forged one can at most return a different page of public data; it is still validated.
const cursorSchema = z.object({
  v: z.literal(1),
  a: z.number().int().nonnegative(),
  s: z.union([z.literal(0), z.literal(1)]),
  t: z.number().int(),
  id: z.string().refine(isUuid),
});

export function encodeOfferCursor(c: OfferCursor): string {
  const payload = { v: 1, a: c.asOf.getTime(), s: c.segment, t: c.opensAt.getTime(), id: c.id };
  return Buffer.from(JSON.stringify(payload)).toString('base64url');
}

export function decodeOfferCursor(raw: string): OfferCursor | null {
  try {
    const parsed = cursorSchema.safeParse(JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')));
    if (!parsed.success) return null;
    const c = parsed.data;
    return { asOf: new Date(c.a), segment: c.s, opensAt: new Date(c.t), id: c.id };
  } catch {
    return null;
  }
}

export function registerOfferRoutes(app: FastifyInstance, deps: { db: Db; clock: Clock; config: Config }): void {
  const { db, clock, config } = deps;

  app.get('/api/offers', async (request, reply) => {
    const parsed = offersQuery.safeParse(request.query);
    if (!parsed.success) {
      const issues = parsed.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message }));
      return reply.code(400).send({ error: 'INVALID_QUERY', issues });
    }
    const q = parsed.data;
    const cursor = q.cursor ? decodeOfferCursor(q.cursor) : null;
    if (q.cursor && !cursor) return reply.code(400).send({ error: 'INVALID_CURSOR' });

    const now = clock.now();
    const page = await listOffers(db, {
      now,
      limit: q.limit,
      cursor,
      filters: {
        search: q.q,
        gameId: q.game,
        category: q.category,
        opensFrom: q.opensFrom ? new Date(q.opensFrom) : undefined,
        opensTo: q.opensTo ? new Date(q.opensTo) : undefined,
        when: q.live === 'true' ? 'live' : q.upcoming === 'true' ? 'upcoming' : undefined,
        inStock: q.inStock === 'true',
      },
    });

    return {
      offers: page.offers.map(({ imagePath, ...o }) => ({
        ...o,
        imageUrl: assetUrl(config.assetsBaseUrl, imagePath),
        // Status at this moment; the client keeps the countdown going from serverTime.
        status: o.opensAt.getTime() > now.getTime() ? 'upcoming' : o.available > 0 ? 'live' : 'sold_out',
      })),
      nextCursor: page.nextCursor ? encodeOfferCursor(page.nextCursor) : null,
      // "similar": no name contained the search, these are the closest ("did you mean").
      match: page.match,
      serverTime: now,
    };
  });

  // Rarely changes and is the same for everyone: safe to cache briefly.
  app.get('/api/games', async (_request, reply) => {
    const games = await listGames(db);
    reply.header('cache-control', 'public, max-age=300');
    const url = (path: string) => assetUrl(config.assetsBaseUrl, path)!;
    return {
      games: games.map((g) => ({
        id: g.id,
        name: g.name,
        coverUrl: url(g.coverPath),
        logoUrl: url(g.logoPath),
        backdropUrl: url(g.backdropPath),
        coinUrl: url(g.coinPath),
      })),
    };
  });
}
