import { categorySchema, type Category } from '../api/schemas';

/*
 * Offer list filters live in the URL (?q=&game=&category=&from=&to=&live=1), so a filtered
 * list can be linked, reloaded and navigated with Back. Anything invalid in the URL falls
 * back to "no filter" instead of breaking the page.
 */

export interface OfferFilters {
  q: string;
  game: string;
  category: Category | '';
  /** Local calendar day, YYYY-MM-DD (native date input). */
  from: string;
  to: string;
  live: boolean;
}

export const EMPTY_FILTERS: OfferFilters = { q: '', game: '', category: '', from: '', to: '', live: false };

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const GAME_RE = /^[a-z0-9-]{1,64}$/;

export function parseFilters(params: URLSearchParams): OfferFilters {
  const category = categorySchema.safeParse(params.get('category'));
  const day = (v: string | null) => (v && DAY_RE.test(v) && !Number.isNaN(localDayStart(v).getTime()) ? v : '');
  const game = params.get('game') ?? '';
  return {
    q: (params.get('q') ?? '').slice(0, 100),
    game: GAME_RE.test(game) ? game : '',
    category: category.success ? category.data : '',
    from: day(params.get('from')),
    to: day(params.get('to')),
    live: params.get('live') === '1',
  };
}

/** URL query for the filters; only what differs from the default. */
export function filtersToSearch(f: OfferFilters): URLSearchParams {
  const p = new URLSearchParams();
  if (f.q.trim()) p.set('q', f.q);
  if (f.game) p.set('game', f.game);
  if (f.category) p.set('category', f.category);
  if (f.from) p.set('from', f.from);
  if (f.to) p.set('to', f.to);
  if (f.live) p.set('live', '1');
  return p;
}

export function hasFilters(f: OfferFilters): boolean {
  return filtersToSearch(f).toString() !== '';
}

/** The start of a local calendar day. */
function localDayStart(day: string): Date {
  return new Date(`${day}T00:00:00`);
}

/** The last millisecond of a local calendar day. */
function localDayEnd(day: string): Date {
  return new Date(`${day}T23:59:59.999`);
}

/** A date range is invalid when "from" is after "to". */
export function rangeError(f: OfferFilters): string | null {
  if (f.from && f.to && localDayStart(f.from) > localDayEnd(f.to)) return 'The start date is after the end date.';
  return null;
}

/**
 * Query string for GET /api/offers. Calendar days are sent as exact instants of the player's
 * own day boundaries (the API compares instants). An invalid range is not sent.
 */
export function filtersToApiQuery(f: OfferFilters): string {
  const p = new URLSearchParams();
  if (f.q.trim()) p.set('q', f.q.trim());
  if (f.game) p.set('game', f.game);
  if (f.category) p.set('category', f.category);
  if (!rangeError(f)) {
    if (f.from) p.set('opensFrom', localDayStart(f.from).toISOString());
    if (f.to) p.set('opensTo', localDayEnd(f.to).toISOString());
  }
  if (f.live) p.set('live', 'true');
  return p.toString();
}
