import { useCallback, useMemo } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useGames } from '../api/queries';
import type { Game } from '../api/schemas';
import { OFFERS_PAGE_SIZE, useOffers } from '../api/store';
import { errorMessage } from '../ui/errors';
import { FilterBar } from './FilterBar';
import { filtersToApiQuery, filtersToSearch, parseFilters, type OfferFilters } from './filters';
import { OfferCard, OfferCardSkeleton } from './OfferCard';
import { useInfiniteScroll } from './useInfiniteScroll';

/** Skeletons shown while the next page loads: one row of the grid. */
const NEXT_PAGE_SKELETONS = 3;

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

  const { hasNextPage, isFetchingNextPage, fetchNextPage, isError } = offers;
  const loadMore = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage && !isError) void fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, isError, fetchNextPage]);
  const sentinel = useInfiniteScroll(loadMore, Boolean(hasNextPage));

  const selectedGame = filters.game ? gamesById.get(filters.game) : undefined;
  const items = offers.data?.pages.flatMap((page) => page.offers.map((offer) => ({ offer, listAt: page.serverTime.getTime() })));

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

      <FilterBar filters={filters} games={games.data ?? []} onChange={setFilters} />

      {offers.isError && !items?.length ? (
        <div role="alert" className="rounded-xl border border-danger-400/40 bg-danger-400/10 p-6">
          <p>{errorMessage(offers.error)}</p>
          <button type="button" onClick={() => void offers.refetch()} className="mt-3 text-sm text-accent-400 underline">
            Try again
          </button>
        </div>
      ) : items && items.length === 0 ? (
        <p className="rounded-xl border border-ink-700 p-8 text-center text-ink-300">No drops match these filters.</p>
      ) : (
        <ul className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3" aria-busy={offers.isPending || isFetchingNextPage}>
          {items
            ? items.map(({ offer, listAt }) => (
                <li key={offer.id}>
                  <OfferCard offer={offer} game={gamesById.get(offer.gameId)} listAt={listAt} />
                </li>
              ))
            : Array.from({ length: OFFERS_PAGE_SIZE }, (_, i) => (
                <li key={`s${i}`}>
                  <OfferCardSkeleton />
                </li>
              ))}
          {isFetchingNextPage &&
            Array.from({ length: NEXT_PAGE_SKELETONS }, (_, i) => (
              <li key={`n${i}`}>
                <OfferCardSkeleton />
              </li>
            ))}
        </ul>
      )}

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
