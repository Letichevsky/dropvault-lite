import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router';
import { useMe } from '../api/queries';

/**
 * Pages for a logged-in player. Others are sent to login and brought back afterwards.
 * With `admin`, a logged-in non-admin sees "no access". This only shapes the UI: the
 * server checks the role on every admin request.
 */
export function RequireAuth({ children, admin = false }: { children: ReactNode; admin?: boolean }) {
  const me = useMe();
  const location = useLocation();
  if (me.isPending) {
    return (
      <p role="status" className="text-ink-300">
        Loading…
      </p>
    );
  }
  if (!me.data) {
    return <Navigate to={`/login?next=${encodeURIComponent(location.pathname + location.search)}`} replace />;
  }
  if (admin && me.data.role !== 'admin') {
    return (
      <div className="mt-16 text-center">
        <h1 className="text-2xl font-semibold">No access</h1>
        <p className="mt-2 text-ink-300">This page is for admins.</p>
      </div>
    );
  }
  return children;
}
