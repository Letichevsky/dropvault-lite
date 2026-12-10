import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { apiRequest } from '../api/client';
import { queryKeys, useMe } from '../api/queries';
import { myReservationsSchema, type ActiveReservation, type MyReservations } from '../api/schemas';
import { serverNow } from '../lib/serverClock';
import { subscribeTick } from '../lib/ticker';

/*
 * My active reservations: one query, shared by the header counter, the block on My purchases
 * and every offer card. Kept current by:
 *  - reserve (onSettled) and live payment events (paid -> gone, units owned): re-fetch;
 *  - the shared ticker: a reservation whose window ends disappears at that second, then the
 *    list is re-fetched from the server.
 * Cards read only their own offer's slice (select), so a re-fetch re-renders only a card
 * whose reservation actually changed.
 */

const EMPTY: ActiveReservation[] = [];
const noSubscribe = () => () => undefined;

function useMyReservationsQuery<T>(select: (d: MyReservations) => T) {
  const me = useMe();
  return useQuery({
    queryKey: queryKeys.myReservations,
    queryFn: ({ signal }) => apiRequest('/me/reservations', myReservationsSchema, { signal }),
    enabled: Boolean(me.data),
    staleTime: 30_000,
    select,
  });
}

const selectReservations = (d: MyReservations) => d.reservations;

/** My reservations whose window has not ended (server clock). Updates by itself at expiry. */
export function useActiveReservations(): ActiveReservation[] {
  const qc = useQueryClient();
  const all = useMyReservationsQuery(selectReservations).data ?? EMPTY;
  // Re-renders only when the number of ended ones changes; ticks only while there are any.
  const ended = useSyncExternalStore(all.length > 0 ? subscribeTick : noSubscribe, () =>
    all.reduce((n, r) => (r.expiresAt.getTime() <= serverNow() ? n + 1 : n), 0),
  );
  useEffect(() => {
    // The server has released (or will release) it: bring the list in line.
    if (ended > 0) void qc.invalidateQueries({ queryKey: queryKeys.myReservations });
  }, [ended, qc]);
  return ended === 0 ? all : all.filter((r) => r.expiresAt.getTime() > serverNow());
}

export interface MyStake {
  /** My active reservation of this offer (it may end; the card checks the time). */
  held: ActiveReservation | null;
  /** Units of this offer I own (confirmed orders). */
  owned: number;
  maxUnits: number;
}

const NO_STAKE: MyStake = { held: null, owned: 0, maxUnits: 3 };

/** What I hold and own of one offer, for its card. Logged out: nothing. */
export function useMyStake(offerId: string): MyStake {
  const select = useCallback(
    (d: MyReservations): MyStake => ({
      held: d.reservations.find((r) => r.offerId === offerId) ?? null,
      owned: d.ownedUnits.find((u) => u.offerId === offerId)?.units ?? 0,
      maxUnits: d.maxUnitsPerOffer,
    }),
    [offerId],
  );
  return useMyReservationsQuery(select).data ?? NO_STAKE;
}
