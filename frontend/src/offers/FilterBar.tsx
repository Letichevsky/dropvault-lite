import { useEffect, useId, useState } from 'react';
import type { Category, Game } from '../api/schemas';
import { EMPTY_FILTERS, hasFilters, rangeError, type OfferFilters } from './filters';

const CATEGORIES: Array<{ value: Category | ''; label: string }> = [
  { value: '', label: 'All' },
  { value: 'currency_pack', label: 'Coin packs' },
  { value: 'skin', label: 'Cars' },
  { value: 'bundle', label: 'Bundles' },
];

const input = 'h-10 rounded-lg border border-ink-600 bg-ink-900 px-3 text-sm text-ink-100';

/**
 * Filter controls. Every change goes straight to the URL (the single source of truth); the
 * search box waits 300 ms after typing stops, so each keystroke does not start a request.
 */
export function FilterBar({
  filters,
  games,
  onChange,
  searching = false,
}: {
  filters: OfferFilters;
  games: Game[];
  onChange: (next: OfferFilters) => void;
  /** A search request is running (already delayed against flicker by the caller). */
  searching?: boolean;
}) {
  const ids = { q: useId(), game: useId(), from: useId(), to: useId(), live: useId(), range: useId() };
  const [q, setQ] = useState(filters.q);
  const [lastUrlQ, setLastUrlQ] = useState(filters.q);

  // The URL changed from outside (Back, "Clear"): show its search text.
  if (filters.q !== lastUrlQ) {
    setLastUrlQ(filters.q);
    setQ(filters.q);
  }

  useEffect(() => {
    if (q === filters.q) return;
    const t = setTimeout(() => onChange({ ...filters, q }), 300);
    return () => clearTimeout(t);
  }, [q, filters, onChange]);

  const range = rangeError(filters);

  return (
    <form role="search" aria-label="Filter drops" onSubmit={(e) => e.preventDefault()} className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-4">
        <div className="flex min-w-56 flex-1 flex-col gap-1">
          <label htmlFor={ids.q} className="text-xs font-medium text-ink-300">
            Search by name
          </label>
          <div className="relative">
            <input
              id={ids.q}
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => {
                // Esc clears the search at once (no debounce: the intent is clear).
                if (e.key === 'Escape' && q !== '') {
                  e.preventDefault();
                  setQ('');
                  onChange({ ...filters, q: '' });
                }
              }}
              placeholder="e.g. M3 E46"
              maxLength={100}
              aria-describedby={ids.q + '-hint'}
              className={`${input} w-full pr-10`}
            />
            {searching && (
              <span
                data-testid="search-spinner"
                aria-hidden="true"
                className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin rounded-full border-2 border-ink-600 border-t-accent-400"
              />
            )}
            <span id={ids.q + '-hint'} className="sr-only">
              Press Escape to clear.
            </span>
          </div>
          <span role="status" className="sr-only">
            {searching ? 'Searching…' : ''}
          </span>
        </div>
        <div className="flex w-full flex-col gap-1 sm:w-auto">
          <label htmlFor={ids.game} className="text-xs font-medium text-ink-300">
            Game
          </label>
          <select
            id={ids.game}
            value={filters.game}
            onChange={(e) => onChange({ ...filters, game: e.target.value })}
            className={`${input} select-field w-full`}
          >
            <option value="">All games</option>
            {games.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
        </div>
        {/* The two dates are a pair: they stay side by side, also on a narrow screen. */}
        <div className="flex w-full gap-4 sm:w-auto">
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <label htmlFor={ids.from} className="text-xs font-medium text-ink-300">
              Opens from
            </label>
            <input
              id={ids.from}
              type="date"
              value={filters.from}
              onChange={(e) => onChange({ ...filters, from: e.target.value })}
              aria-describedby={range ? ids.range : undefined}
              aria-invalid={range ? true : undefined}
              className={`${input} w-full min-w-0`}
            />
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <label htmlFor={ids.to} className="text-xs font-medium text-ink-300">
              Opens until
            </label>
            <input
              id={ids.to}
              type="date"
              value={filters.to}
              onChange={(e) => onChange({ ...filters, to: e.target.value })}
              aria-describedby={range ? ids.range : undefined}
              aria-invalid={range ? true : undefined}
              className={`${input} w-full min-w-0`}
            />
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-4">
        <fieldset className="flex flex-wrap items-center gap-1">
          <legend className="sr-only">Category</legend>
          {CATEGORIES.map((c) => (
            <label
              key={c.value || 'all'}
              className={`cursor-pointer rounded-full border px-3 py-1.5 text-sm has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent-400 ${
                filters.category === c.value
                  ? 'border-accent-500 bg-accent-500/15 text-ink-100'
                  : 'border-ink-600 text-ink-300 hover:text-ink-100'
              }`}
            >
              <input
                type="radio"
                name="category"
                value={c.value}
                checked={filters.category === c.value}
                onChange={() => onChange({ ...filters, category: c.value })}
                className="sr-only"
              />
              {c.label}
            </label>
          ))}
        </fieldset>
        <label htmlFor={ids.live} className="flex cursor-pointer items-center gap-2 text-sm text-ink-300">
          <input
            id={ids.live}
            type="checkbox"
            checked={filters.live}
            onChange={(e) => onChange({ ...filters, live: e.target.checked })}
            className="h-4 w-4 accent-accent-500"
          />
          Live now only
        </label>
        {hasFilters(filters) && (
          <button
            type="button"
            onClick={() => {
              setQ('');
              onChange({ ...EMPTY_FILTERS });
            }}
            className="ml-auto text-sm text-accent-400 underline"
          >
            Clear filters
          </button>
        )}
      </div>
      {range && (
        <p id={ids.range} role="alert" className="text-sm text-warn-400">
          {range} The date range is ignored until it is fixed.
        </p>
      )}
    </form>
  );
}
