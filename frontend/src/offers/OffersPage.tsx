import { useCallback, useMemo } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useGames } from '../api/queries';
import type { Game } from '../api/schemas';
import { OFFERS_PAGE_SIZE, useOffers } from '../api/store';
import { useDelayedFlag } from '../lib/useDelayedFlag';
import { errorMessage } from '../ui/errors';
import { FilterBar } from './FilterBar';
import { filtersToApiQuery, filtersToSearch, parseFilters, type OfferFilters } from './filters';
import { OfferCard, OfferCardSkeleton } from './OfferCard';
import { useInfiniteScroll } from './useInfiniteScroll';

/** Skeletons shown while the next page loads: one row of the grid. */
const NEXT_PAGE_SKELETONS = 3;
/** Entrance stagger: each card of a page starts a little later, capped so it stays short. */
const STAGGER_MS = 35;
const STAGGER_MAX_STEPS = 8;

export function OffersPage() {
  const [params, setParams] = useSearchParams();
  const filters = useMemo(() => parseFilters(params), [params]);
  const apiQuery = filtersToApiQuery(filters);
  const games = useGames();
  const gamesById = useMemo(() => new Map<string, Game>((games.data ?? []).map((g) => [g.id, g])), [games.data]);
  const offers = useOffers(apiQuery);

  const setFilters = useCallback(
    (next: OfferFilters) => setParams(filtersToSearch(next), { replace: true }),
    [setParams],
  );

  const { hasNextPage, isFetchingNextPage, fetchNextPage, isError, isPlaceholderData, isFetching } = offers;
  const loadMore = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage && !isError && !isPlaceholderData) void fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, isError, isPlaceholderData, fetchNextPage]);
  const sentinel = useInfiniteScroll(loadMore, Boolean(hasNextPage) && !isPlaceholderData);

  const pages = offers.data?.pages;
  const items = useMemo(
    () =>
      pages?.flatMap((page) =>
        page.offers.map((offer, i) => ({ offer, listAt: page.serverTime.getTime(), indexInPage: i })),
      ),
    [pages],
  );
  const match = pages?.[0]?.match ?? 'exact';

  // Loading cues, all delayed against flicker (nothing under 150 ms, then at least 300 ms).
  const firstLoad = useDelayedFlag(!items && offers.isPending);
  // New filters: the previous results stay, dimmed, until the new ones arrive.
  const updating = useDelayedFlag(isPlaceholderData && isFetching);
  const nextPage = useDelayedFlag(isFetchingNextPage);
  const searching = useDelayedFlag(filters.q.trim() !== '' && isFetching && !isFetchingNextPage);

  const selectedGame = filters.game ? gamesById.get(filters.game) : undefined;
  // Highlight only once the shown results belong to the current search: the previous results,
  // kept on screen while new ones load, must not be marked with the new text. ("Did you mean"
  // results contain no exact occurrence by definition, so nothing is marked there.)
  const highlight = isPlaceholderData ? '' : filters.q.trim();

  return (
    <section aria-labelledby="offers-title" className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center gap-4">
        {selectedGame ? (
          <h1 id="offers-title" className="flex items-center gap-3">
            <img src={selectedGame.logoUrl} alt="" className="h-12 w-auto" />
            <span className="text-2xl font-bold">{selectedGame.name} drops</span>
          </h1>
        ) : (
          <h1 id="offers-title" className="text-2xl font-bold">
            All drops
          </h1>
        )}
        <Link to="/" className="ml-auto text-sm text-accent-400 underline">
          Pick a game
        </Link>
      </div>

      <FilterBar filters={filters} games={games.data ?? []} onChange={setFilters} searching={searching} />

      {match === 'similar' && items && items.length > 0 && !isPlaceholderData && (
        <p role="status" className="text-sm text-ink-300">
          No exact matches for “{filters.q.trim()}”. <span className="font-semibold text-ink-100">Did you mean:</span>
        </p>
      )}

      <div className="relative min-h-96">
        {/* Subtle cue while new results load over the previous ones. */}
        <div
          aria-hidden="true"
          className={`absolute inset-x-0 -top-3 h-0.5 overflow-hidden rounded-full transition-opacity duration-200 ${
            updating ? 'opacity-100' : 'opacity-0'
          }`}
        >
          <div className="h-full w-1/3 animate-[progress-slide_1.1s_ease-in-out_infinite] bg-accent-400 motion-reduce:w-full motion-reduce:animate-none" />
        </div>
        <span role="status" className="sr-only">
          {updating ? 'Updating results…' : ''}
        </span>

        {offers.isError && !items?.length ? (
          <div role="alert" className="rounded-xl border border-danger-400/40 bg-danger-400/10 p-6">
            <p>{errorMessage(offers.error)}</p>
            <button type="button" onClick={() => void offers.refetch()} className="mt-3 text-sm text-accent-400 underline">
              Try again
            </button>
          </div>
        ) : items && items.length === 0 ? (
          <p className="rounded-xl border border-ink-700 p-8 text-center text-ink-300">
            {filters.q.trim() ? `Nothing found for “${filters.q.trim()}”.` : 'No drops match these filters.'}
          </p>
        ) : (
          <ul
            data-testid="offer-grid"
            className={`grid gap-6 transition-opacity duration-200 sm:grid-cols-2 lg:grid-cols-3 ${updating ? 'opacity-60' : ''}`}
            aria-busy={offers.isPending || isFetching}
          >
            {items
              ? items.map(({ offer, listAt, indexInPage }) => (
                  <li
                    key={offer.id}
                    className="motion-safe:animate-card-in"
                    style={{ animationDelay: `${Math.min(indexInPage, STAGGER_MAX_STEPS) * STAGGER_MS}ms` }}
                  >
                    <OfferCard offer={offer} game={gamesById.get(offer.gameId)} listAt={listAt} highlight={highlight} />
                  </li>
                ))
              : firstLoad &&
                Array.from({ length: OFFERS_PAGE_SIZE }, (_, i) => (
                  <li key={`s${i}`}>
                    <OfferCardSkeleton />
                  </li>
                ))}
            {nextPage &&
              Array.from({ length: NEXT_PAGE_SKELETONS }, (_, i) => (
                <li key={`n${i}`}>
                  <OfferCardSkeleton />
                </li>
              ))}
          </ul>
        )}
      </div>

      {offers.isError && items?.length ? (
        <p role="alert" className="text-center text-sm text-danger-400">
          Could not load more drops.{' '}
          <button type="button" onClick={() => void fetchNextPage()} className="text-accent-400 underline">
            Try again
          </button>
        </p>
      ) : null}
      <div ref={sentinel} aria-hidden="true" className="h-px" />
    </section>
  );
}
