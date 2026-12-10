import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useMemo } from 'react';
import { useGames } from '../api/queries';
import type { Game } from '../api/schemas';
import { SHELF_SIZE, shelfKey, useOfferShelf } from '../api/store';
import { useHasPassed } from '../lib/ticker';
import { OfferCard, OfferCardSkeleton } from '../offers/OfferCard';
import { errorMessage } from '../ui/errors';

/** When the nearest upcoming drop opens, both shelves re-read: it moves to "Live now". */
function RefreshWhenOpens({ at }: { at: Date }) {
  const qc = useQueryClient();
  const opened = useHasPassed(at);
  useEffect(() => {
    if (opened) void qc.invalidateQueries({ queryKey: shelfKey });
  }, [opened, qc]);
  return null;
}

/**
 * A row of up to four offer cards on the home page. The same cards as the list (live stock,
 * countdowns, my reservation), from one small query.
 */
export function OfferShelf({ title, apiQuery, empty }: { title: string; apiQuery: string; empty: string }) {
  const titleId = useId();
  const shelf = useOfferShelf(apiQuery);
  const games = useGames();
  const gamesById = useMemo(() => new Map<string, Game>((games.data ?? []).map((g) => [g.id, g])), [games.data]);
  const page = shelf.data;
  const nextToOpen = page?.offers.find((o) => o.status === 'upcoming');

  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-4">
      <h2 id={titleId} className="text-xl font-semibold">
        {title}
      </h2>
      {shelf.isError ? (
        <p role="alert" className="text-sm text-danger-400">
          {errorMessage(shelf.error)}{' '}
          <button type="button" onClick={() => void shelf.refetch()} className="underline">
            Try again
          </button>
        </p>
      ) : page && page.offers.length === 0 ? (
        <p className="rounded-xl border border-ink-700 p-6 text-center text-sm text-ink-300">{empty}</p>
      ) : (
        <ul
          // Four in a row only where a card is as wide as on the list page (xl); two below.
          className="grid gap-6 sm:grid-cols-2 xl:grid-cols-4"
          aria-busy={shelf.isPending}
        >
          {page
            ? page.offers.map((offer) => (
                <li key={offer.id}>
                  <OfferCard offer={offer} game={gamesById.get(offer.gameId)} listAt={page.serverTime.getTime()} />
                </li>
              ))
            : Array.from({ length: SHELF_SIZE }, (_, i) => (
                <li key={i}>
                  <OfferCardSkeleton />
                </li>
              ))}
        </ul>
      )}
      {nextToOpen && <RefreshWhenOpens at={nextToOpen.opensAt} />}
    </section>
  );
}
