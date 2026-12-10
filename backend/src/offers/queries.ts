import type { Db } from '../db/pool.js';
import { withTransaction } from '../db/tx.js';

/*
 * Offer list (read side).
 *
 * Sort order: live drops first, newest opened first; then upcoming drops, soonest first.
 * A player opens the store to buy what is on sale now, and the freshest drop is the one
 * most likely to sell out; after that, what opens next is what they wait for. Two keyset
 * segments, each served by the (opens_at, id) index:
 *   segment 0 (live):     opens_at <= asOf  ORDER BY opens_at DESC, id DESC
 *   segment 1 (upcoming): opens_at >  asOf  ORDER BY opens_at ASC,  id ASC
 *
 * "asOf" is frozen in the cursor at the first page. Without it, a drop that opens while the
 * player scrolls would move from the upcoming segment to the live one between two pages and
 * be shown twice or skipped. Countdowns and the live/upcoming status of each item still use
 * the real current time.
 *
 * Free stock is computed on read: stock - sold - reserved, plus the units of reservations
 * whose window has already ended but which the sweeper has not released yet. So a displayed
 * number never lags behind expiry. This is display only: reserve() decides under a row lock.
 */

export type Category = 'currency_pack' | 'skin' | 'bundle';

export interface OfferFilters {
  /** Case-insensitive substring of the name. % and _ are matched literally. */
  search?: string;
  gameId?: string;
  category?: Category;
  opensFrom?: Date;
  opensTo?: Date;
  /** Only drops that are open now, or only those not open yet. Default: both. */
  when?: 'live' | 'upcoming';
  /** Only drops with free units right now (the home page's "Live now" shelf). */
  inStock?: boolean;
}

export interface OfferCursor {
  asOf: Date;
  segment: 0 | 1;
  opensAt: Date;
  id: string;
}

export interface OfferRow {
  id: string;
  gameId: string;
  gameName: string;
  name: string;
  category: Category;
  priceCents: number;
  imagePath: string | null;
  opensAt: Date;
  stock: number;
  available: number;
  /** Currency pack: coins in the pack. Bundle: bonus coins or null. Skin: null. */
  coins: number | null;
}

/** Escapes LIKE wildcards so user input is matched literally (used with ESCAPE '\'). */
export function escapeLike(input: string): string {
  return input.replace(/[\\%_]/g, (c) => `\\${c}`);
}

// Units of reservations whose window has ended but are still marked active. Uses the
// partial index reservations_active_expiry_idx (offer_id, expires_at) WHERE active.
// $1 is always "now".
const EXPIRED_UNRELEASED = `
  LEFT JOIN LATERAL (
    SELECT sum(r.quantity)::int AS units
      FROM reservations r
     WHERE r.offer_id = o.id AND r.status = 'active' AND r.expires_at <= $1
  ) x ON true`;

const AVAILABLE = `(o.stock - o.sold - o.reserved + coalesce(x.units, 0))`;

type Segment = 0 | 1;

/**
 * Typo tolerance: word similarity (pg_trgm) at or above this counts as "did you mean".
 * Measured on the catalogue: real typos score 0.57-0.91 ("porshe", "skylin", "mercedez",
 * "volksvagen"), unrelated words about 0.17. Limitation: a transposition inside a very short
 * word ("bwm" for "BMW", 0.25) is not caught; trigrams carry little signal in three letters.
 */
export const SIMILARITY_THRESHOLD = 0.4;

/** Conditions shared by both search modes (everything except the name match). */
function filterConditions(filters: OfferFilters, bind: (v: unknown) => string): string[] {
  const where: string[] = [];
  if (filters.gameId) where.push(`o.game_id = ${bind(filters.gameId)}`);
  if (filters.category) where.push(`o.category = ${bind(filters.category)}`);
  if (filters.opensFrom) where.push(`o.opens_at >= ${bind(filters.opensFrom)}`);
  if (filters.opensTo) where.push(`o.opens_at <= ${bind(filters.opensTo)}`);
  // The same free-stock expression the list shows (needs the EXPIRED_UNRELEASED join).
  if (filters.inStock) where.push(`${AVAILABLE} > 0`);
  return where;
}

type OfferDbRow = {
  id: string;
  game_id: string;
  game_name: string;
  name: string;
  category: Category;
  price_cents: number;
  image_url: string | null;
  opens_at: Date;
  stock: number;
  available: number;
  coins: number | null;
};

const OFFER_COLUMNS = `o.id, o.game_id, g.name AS game_name, o.name, o.category, o.price_cents, o.image_url,
              o.opens_at, o.stock, ${AVAILABLE} AS available, o.coins`;

function toOfferRow(r: OfferDbRow): OfferRow {
  return {
    id: r.id,
    gameId: r.game_id,
    gameName: r.game_name,
    name: r.name,
    category: r.category,
    priceCents: r.price_cents,
    imagePath: r.image_url,
    opensAt: r.opens_at,
    stock: r.stock,
    available: r.available,
    coins: r.coins,
  };
}

/**
 * "Did you mean": the closest names by trigram word similarity, with every other filter
 * applied. One page, best match first. The <% operator is served by the trigram GIN index;
 * its threshold is a setting, so it is set for this transaction only (SET LOCAL).
 */
async function similarOffers(
  db: Db,
  input: { filters: OfferFilters; search: string; now: Date; limit: number },
): Promise<OfferRow[]> {
  // $1 = now: free stock and, here, also the live boundary (suggestions are always a first
  // page, so there is no frozen asOf). Every parameter must be used, or Postgres cannot type it.
  const params: unknown[] = [input.now];
  const bind = (value: unknown) => `$${params.push(value)}`;
  const where = filterConditions(input.filters, bind);
  if (input.filters.when === 'live') where.push('o.opens_at <= $1');
  if (input.filters.when === 'upcoming') where.push('o.opens_at > $1');
  const q = `${bind(input.search)}::text`;
  where.push(`${q} <% o.name`);
  return withTransaction(db, async (tx) => {
    await tx.query(`SET LOCAL pg_trgm.word_similarity_threshold = ${SIMILARITY_THRESHOLD}`);
    const { rows } = await tx.query<OfferDbRow>(
      `SELECT ${OFFER_COLUMNS}
         FROM offers o
         JOIN games g ON g.id = o.game_id
         ${EXPIRED_UNRELEASED}
        WHERE ${where.join(' AND ')}
        ORDER BY word_similarity(${q}, o.name) DESC, o.opens_at DESC, o.id
        LIMIT ${bind(input.limit)}`,
      params,
    );
    return rows.map(toOfferRow);
  });
}

export async function listOffers(
  db: Db,
  input: { filters: OfferFilters; now: Date; limit: number; cursor: OfferCursor | null },
): Promise<{ offers: OfferRow[]; nextCursor: OfferCursor | null; match: 'exact' | 'similar' }> {
  const { filters, now, limit, cursor } = input;
  const asOf = cursor?.asOf ?? now;

  // $1 = now (free stock), $2 = asOf (segments). Filters append their own parameters;
  // values are always bound parameters, never concatenated into the SQL.
  const baseParams: unknown[] = [now, asOf];
  const bind = (value: unknown) => `$${baseParams.push(value)}`;
  const where: string[] = [];
  if (filters.search) where.push(`o.name ILIKE ${bind(`%${escapeLike(filters.search)}%`)} ESCAPE '\\'`);
  where.push(...filterConditions(filters, bind));

  async function segment(seg: Segment, take: number): Promise<Array<OfferRow & { segment: Segment }>> {
    const params = [...baseParams];
    const local = (value: unknown) => `$${params.push(value)}`;
    const conditions = [...where, seg === 0 ? 'o.opens_at <= $2' : 'o.opens_at > $2'];
    if (cursor && cursor.segment === seg) {
      const cmp = seg === 0 ? '<' : '>';
      conditions.push(`(o.opens_at, o.id) ${cmp} (${local(cursor.opensAt)}, ${local(cursor.id)}::uuid)`);
    }
    const dir = seg === 0 ? 'DESC' : 'ASC';
    const { rows } = await db.query<OfferDbRow>(
      `SELECT ${OFFER_COLUMNS}
         FROM offers o
         JOIN games g ON g.id = o.game_id
         ${EXPIRED_UNRELEASED}
        WHERE ${conditions.join(' AND ')}
        ORDER BY o.opens_at ${dir}, o.id ${dir}
        LIMIT ${local(take)}`,
      params,
    );
    return rows.map((r) => ({ ...toOfferRow(r), segment: seg }));
  }

  // Fetch one extra row to know whether there is a next page, without a COUNT(*).
  let rows: Array<OfferRow & { segment: Segment }> = [];
  // "live" reads only segment 0, "upcoming" only segment 1 (a cursor from the other segment
  // can then only be forged and yields an empty page).
  if (filters.when !== 'upcoming' && (!cursor || cursor.segment === 0)) rows = await segment(0, limit + 1);
  if (rows.length <= limit && filters.when !== 'live') {
    rows = rows.concat(await segment(1, limit + 1 - rows.length));
  }

  // No exact match on a fresh search: offer the closest names instead ("did you mean").
  if (rows.length === 0 && filters.search && !cursor) {
    const similar = await similarOffers(db, { filters, search: filters.search, now, limit });
    return { offers: similar, nextCursor: null, match: 'similar' };
  }

  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  const nextCursor =
    rows.length > limit && last ? { asOf, segment: last.segment, opensAt: last.opensAt, id: last.id } : null;
  const offers: OfferRow[] = page.map(({ segment: _segment, ...offer }) => offer);
  return { offers, nextCursor, match: 'exact' };
}

/** Free stock for a set of offers, same formula as the list. Used by live updates. */
export async function availabilityOf(db: Db, offerIds: string[], now: Date): Promise<Map<string, number>> {
  const { rows } = await db.query<{ id: string; available: number }>(
    `SELECT o.id, ${AVAILABLE} AS available
       FROM offers o
       ${EXPIRED_UNRELEASED}
      WHERE o.id = ANY($2::uuid[])`,
    [now, offerIds],
  );
  return new Map(rows.map((r) => [r.id, r.available]));
}

export interface GameRow {
  id: string;
  name: string;
  coverPath: string;
  logoPath: string;
  backdropPath: string;
  coinPath: string;
}

export async function listGames(db: Db): Promise<GameRow[]> {
  const { rows } = await db.query<{
    id: string;
    name: string;
    cover_url: string;
    logo_url: string;
    backdrop_url: string;
    coin_url: string;
  }>('SELECT id, name, cover_url, logo_url, backdrop_url, coin_url FROM games ORDER BY name');
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    coverPath: r.cover_url,
    logoPath: r.logo_url,
    backdropPath: r.backdrop_url,
    coinPath: r.coin_url,
  }));
}
