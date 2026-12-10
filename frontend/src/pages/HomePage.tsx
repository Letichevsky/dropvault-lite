import { Link } from 'react-router';
import { useGames } from '../api/queries';
import { OfferShelf } from './OfferShelf';

/** The storefront: pick a game, what is on sale now, what opens next, then all drops. */
export function HomePage() {
  const games = useGames();

  return (
    <div className="flex flex-col gap-12">
      <section aria-labelledby="home-title" className="flex flex-col gap-6">
        <div>
          <h1 id="home-title" className="text-3xl font-bold">
            Pick a game
          </h1>
          <p className="mt-1 text-ink-300">Limited drops: fixed stock, timed openings, first come first served.</p>
        </div>
        {games.isError ? (
          <p role="alert" className="text-danger-400">
            Could not load the games.{' '}
            <button type="button" onClick={() => void games.refetch()} className="underline">
              Try again
            </button>
          </p>
        ) : (
          <ul className="grid gap-6 sm:grid-cols-2">
            {(games.data ?? [null, null]).map((g, i) => (
              <li key={g?.id ?? i}>
                {g ? (
                  <Link
                    to={`/offers?game=${encodeURIComponent(g.id)}`}
                    className="group block overflow-hidden rounded-xl border border-ink-700 bg-ink-900 hover:border-accent-500"
                  >
                    <div className="aspect-[16/9] overflow-hidden bg-ink-800">
                      {/* The tile already carries the game's logo; the name is in the text below. */}
                      <img
                        src={g.coverUrl}
                        alt=""
                        width={1024}
                        height={576}
                        className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
                      />
                    </div>
                    <div className="flex h-14 items-center justify-between px-4">
                      <span className="font-semibold">{g.name}</span>
                      <span aria-hidden="true" className="text-sm text-accent-400">
                        Browse drops →
                      </span>
                    </div>
                  </Link>
                ) : (
                  <div aria-hidden="true" className="overflow-hidden rounded-xl border border-ink-700 bg-ink-900">
                    <div className="aspect-[16/9] animate-pulse bg-ink-800" />
                    <div className="h-14" />
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Only what can still be bought; the full list keeps sold-out drops. */}
      <OfferShelf title="Live now" apiQuery="live=true&inStock=true" empty="Nothing is on sale right now." />
      <OfferShelf title="Opening soon" apiQuery="upcoming=true" empty="No drops are scheduled yet." />

      <div className="flex justify-center">
        <Link
          to="/offers"
          className="inline-flex h-12 items-center rounded-xl bg-accent-500 px-8 text-base font-semibold text-ink-950 hover:bg-accent-400"
        >
          All drops
        </Link>
      </div>
    </div>
  );
}
