import { Link, NavLink, useLocation, useNavigate } from 'react-router';
import { useLogout, useMe } from '../api/queries';
import { useLiveStatus } from '../live/LiveProvider';
import { useActiveReservations } from '../reservations/myReservations';

const STATUS_TEXT = {
  connecting: 'Connecting to live updates',
  connected: 'Live updates on',
  reconnecting: 'Reconnecting to live updates',
  paused: 'Live updates paused while the tab is hidden',
} as const;

function LiveIndicator() {
  const status = useLiveStatus();
  const color =
    status === 'connected' ? 'bg-ok-400' : status === 'reconnecting' ? 'bg-warn-400 animate-pulse' : 'bg-ink-400';
  return (
    <span className="flex items-center gap-2 text-xs text-ink-300" role="status">
      <span aria-hidden="true" className={`h-2 w-2 rounded-full ${color}`} />
      <span className="hidden sm:inline">{status === 'connected' ? 'Live' : status === 'paused' ? 'Paused' : 'Connecting…'}</span>
      <span className="sr-only">{STATUS_TEXT[status]}</span>
    </span>
  );
}

/** How many reservations are waiting for payment; nothing when none. */
function ReservationCount() {
  const count = useActiveReservations().length;
  if (count === 0) return null;
  return (
    <span className="ml-1 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-accent-500 px-1 text-xs font-bold text-ink-950 tabular-nums">
      {count}
      <span className="sr-only"> active {count === 1 ? 'reservation' : 'reservations'}</span>
    </span>
  );
}

const navClass = ({ isActive }: { isActive: boolean }) =>
  `whitespace-nowrap rounded-md px-1 py-2 text-sm font-medium sm:px-3 ${
    isActive ? 'bg-ink-700 text-ink-100' : 'text-ink-300 hover:text-ink-100'
  }`;

export function Header() {
  const me = useMe();
  const logout = useLogout();
  const navigate = useNavigate();
  const location = useLocation();
  const next = encodeURIComponent(location.pathname + location.search);

  return (
    <header className="border-b border-ink-800 bg-ink-900/80 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-7xl items-center gap-1.5 px-4 sm:gap-4">
        <Link to="/" aria-label="DropVault, home" className="text-base font-bold tracking-wide whitespace-nowrap text-ink-100 sm:text-lg">
          Drop<span className="text-accent-400">Vault</span>
        </Link>
        <nav aria-label="Main" className="flex items-center gap-0.5 sm:gap-1">
          {/* Below sm the logo is the way home (same target), so the header fits at 375 px
              with Purchases, its counter and Admin. */}
          <NavLink to="/" end className={(state) => `hidden sm:inline-block ${navClass(state)}`}>
            Drops
          </NavLink>
          {me.data && (
            <NavLink to="/purchases" className={navClass}>
              {/* Shorter label on narrow screens, so the header fits at 375 px. */}
              <span className="sm:hidden">Purchases</span>
              <span className="hidden sm:inline">My purchases</span>
              <ReservationCount />
            </NavLink>
          )}
          {/* Only a shortcut: the server checks the role on every admin request. */}
          {me.data?.role === 'admin' && (
            <NavLink to="/admin" className={navClass}>
              Admin
            </NavLink>
          )}
        </nav>
        <div className="ml-auto flex items-center gap-2 sm:gap-4">
          <LiveIndicator />
          {me.data ? (
            <>
              {/* The name is visible from sm up; screen readers always get it. */}
              <span className="text-sm text-ink-300">
                <span className="sr-only">Logged in as </span>
                <span className="sr-only sm:not-sr-only">{me.data.displayName}</span>
              </span>
              <button
                type="button"
                onClick={() => logout.mutate(undefined, { onSettled: () => navigate('/') })}
                disabled={logout.isPending}
                className="flex items-center rounded-md border border-ink-600 px-2 py-1.5 text-sm whitespace-nowrap text-ink-100 hover:border-ink-400 disabled:opacity-50 sm:px-3"
              >
                {/* An icon on narrow screens, so the header fits at 375 px with the Admin link. */}
                <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-5 w-5 sm:hidden">
                  <path d="M8 4H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3M13 14l4-4-4-4M17 10H8" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                <span className="sr-only sm:not-sr-only">Log out</span>
              </button>
            </>
          ) : (
            !me.isPending &&
            location.pathname !== '/login' && (
              <Link
                to={`/login?next=${next}`}
                className="rounded-md bg-accent-500 px-3 py-1.5 text-sm font-semibold text-ink-950 hover:bg-accent-400"
              >
                Log in
              </Link>
            )
          )}
        </div>
      </div>
    </header>
  );
}
