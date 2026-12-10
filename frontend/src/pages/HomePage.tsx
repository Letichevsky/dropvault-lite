import { useGames, useMe } from '../api/queries';

/**
 * Foundation placeholder: shows that the API, the session and the bundled art work through
 * nginx. The game picker and the store come in the next branch.
 */
export function HomePage() {
  const me = useMe();
  const games = useGames();

  return (
    <section aria-labelledby="home-title" className="flex flex-col gap-6">
      <div>
        <h1 id="home-title" className="text-3xl font-bold">
          {me.data ? `Welcome back, ${me.data.displayName}` : 'Limited drops for your garage'}
        </h1>
        <p className="mt-2 text-ink-300">The store screens arrive in the next step. Games available:</p>
      </div>
      {games.isError ? (
        <p role="alert" className="text-danger-400">
          Could not load the games.
        </p>
      ) : (
        <ul className="grid gap-6 sm:grid-cols-2">
          {(games.data ?? [null, null]).map((g, i) => (
            <li key={g?.id ?? i} className="overflow-hidden rounded-xl border border-ink-700 bg-ink-900">
              <div className="aspect-[16/9] bg-ink-800">
                {g && <img src={g.coverUrl} alt={g.name} className="h-full w-full object-cover" />}
              </div>
              {/* A game is marked by its logo and name. Coins are currency and appear only on
                  coin packs and bonus badges. */}
              <div className="flex h-14 items-center gap-3 p-3">
                {g && <img src={g.logoUrl} alt="" className="h-8 w-auto" />}
                <span className="text-sm text-ink-300">{g ? g.name : ' '}</span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
