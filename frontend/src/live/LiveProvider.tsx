import { useQueryClient, type Query } from '@tanstack/react-query';
import { useEffect, useSyncExternalStore, type ReactNode } from 'react';
import { queryKeys, useMe } from '../api/queries';
import type { LiveEvent, PaymentView } from '../api/schemas';
import { syncServerClock } from '../lib/serverClock';
import { createLiveConnection, type LiveStatus } from './liveConnection';
import { liveStock } from './stockStore';

// Connection status for the header indicator (a single value, so a tiny store).
let status: LiveStatus = 'connecting';
const statusListeners = new Set<() => void>();
function setStatus(next: LiveStatus): void {
  if (next === status) return;
  status = next;
  for (const l of [...statusListeners]) l();
}
export function useLiveStatus(): LiveStatus {
  return useSyncExternalStore(
    (l) => {
      statusListeners.add(l);
      return () => statusListeners.delete(l);
    },
    () => status,
  );
}

/**
 * Owns the single live stream of this tab and routes its events:
 *  - hello / resync: sync the server clock, drop live stock values and re-fetch what may have
 *    missed events (see below);
 *  - stock: update exactly one offer in the live stock store (only that card re-renders);
 *  - payment: update that payment's cached status, refresh My purchases once there is an
 *    order.
 *  - offer: a new drop was created: re-fetch the offer lists.
 * The stream is (re)opened whenever the session changes, so it is bound to the new session.
 */
export function LiveProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const me = useMe();
  // Wait until we know who is logged in, so we do not open a stream only to replace it.
  const sessionKey = me.isPending ? null : (me.data?.id ?? 'anonymous');

  useEffect(() => {
    if (sessionKey === null) return;

    const onEvent = (event: LiveEvent) => {
      switch (event.type) {
        case 'hello':
        case 'resync': {
          syncServerClock(event.data.serverTime);
          liveStock.clear();
          const connectedAt = Date.now();
          // Data loaded before the stream was there (or in the same millisecond), or still
          // loading from before, may have missed changes: re-fetch exactly those.
          const missedSomething = (q: Query) => q.state.fetchStatus === 'fetching' || q.state.dataUpdatedAt <= connectedAt;
          void qc.invalidateQueries({ queryKey: queryKeys.offers, predicate: missedSomething });
          // Payments may have arrived while the stream was not there.
          void qc.invalidateQueries({ queryKey: queryKeys.myReservations });
          if (event.type === 'resync') {
            void qc.invalidateQueries({ queryKey: ['payment'] });
            void qc.invalidateQueries({ queryKey: ['reservation'] });
          }
          return;
        }
        case 'offer':
          // A new drop: re-fetch the lists. Which lists it belongs in depends on each list's
          // filters, so the server sends no data. The previous results stay on screen while
          // the lists reload (keepPreviousData), so the new card simply appears.
          void qc.invalidateQueries({ queryKey: queryKeys.offers });
          return;
        case 'stock':
          liveStock.update(event.data.offerId, {
            available: event.data.available,
            at: event.data.serverTime.getTime(),
          });
          return;
        case 'payment': {
          const { paymentId, status: paymentStatus, order } = event.data;
          qc.setQueryData<PaymentView>(queryKeys.payment(paymentId), (old) =>
            old ? { ...old, status: paymentStatus, order } : old,
          );
          void qc.invalidateQueries({ queryKey: queryKeys.payment(paymentId) });
          void qc.invalidateQueries({ queryKey: ['reservation'] });
          // Paid: it leaves my active reservations, and its units count as owned.
          void qc.invalidateQueries({ queryKey: queryKeys.myReservations });
          if (order) void qc.invalidateQueries({ queryKey: queryKeys.purchases });
          return;
        }
      }
    };

    const connection = createLiveConnection({ onEvent, onStatus: setStatus });
    connection.start();
    return () => connection.stop();
  }, [sessionKey, qc]);

  return children;
}
