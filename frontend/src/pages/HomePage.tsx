import { Link } from 'react-router';
import { useGames } from '../api/queries';

/** Game picker: click a game to see its drops. */
export function HomePage() {
  const games = useGames();

  return (
    <section aria-labelledby="home-title" className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end gap-4">
        <div>
          <h1 id="home-title" className="text-3xl font-bold">
            Pick a game
          </h1>
          <p className="mt-1 text-ink-300">Limited drops: fixed stock, timed openings, first come first served.</p>
        </div>
        <Link to="/offers" className="ml-auto text-sm text-accent-400 underline">
          Browse all drops
        </Link>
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
  );
}
