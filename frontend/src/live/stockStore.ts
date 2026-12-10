import { useSyncExternalStore } from 'react';

/*
 * Live free stock per offer, outside React state.
 *
 * Why not Zustand: with Zustand every card would subscribe to one store through a selector,
 * and each update runs every subscribed card's selector (O(cards)) before React skips the
 * unchanged ones. Here each offer has its own listener set, so an SSE event for one offer
 * notifies exactly that offer's subscribers (O(1)) and nothing else runs. The whole store
 * is ~40 lines with useSyncExternalStore, and we use none of Zustand's extras (middleware,
 * devtools, actions). Zustand would be a fine choice for broader client state; for a keyed
 * pub/sub this small primitive is the better fit.
 */

export class KeyedStore<V> {
  private readonly values = new Map<string, V>();
  private readonly listeners = new Map<string, Set<() => void>>();

  get(key: string): V | undefined {
    return this.values.get(key);
  }

  /** Sets a value; notifies that key's subscribers only if it actually changed. */
  set(key: string, value: V, same: (a: V, b: V) => boolean = Object.is): void {
    const old = this.values.get(key);
    if (old !== undefined && same(old, value)) return;
    this.values.set(key, value);
    const subs = this.listeners.get(key);
    if (subs) for (const listener of [...subs]) listener();
  }

  subscribe(key: string, listener: () => void): () => void {
    let subs = this.listeners.get(key);
    if (!subs) {
      subs = new Set();
      this.listeners.set(key, subs);
    }
    subs.add(listener);
    return () => {
      subs.delete(listener);
      if (subs.size === 0) this.listeners.delete(key);
    };
  }

  /** Drops all values (e.g. after a resync), notifying their subscribers. */
  clear(): void {
    const keys = [...this.values.keys()];
    this.values.clear();
    for (const key of keys) {
      const subs = this.listeners.get(key);
      if (subs) for (const listener of [...subs]) listener();
    }
  }
}

/**
 * A free-stock value with the server time it describes. Both sources carry one: an SSE stock
 * event its serverTime, an offer list page its serverTime.
 */
export interface StockReading {
  available: number;
  at: number;
}

class LiveStockStore extends KeyedStore<StockReading> {
  /** Keeps a reading only if it is not older than the one already stored. */
  update(offerId: string, reading: StockReading): void {
    const current = this.get(offerId);
    if (current && current.at > reading.at) return;
    this.set(offerId, reading, (a, b) => a.available === b.available && a.at === b.at);
  }
}

export const liveStock = new LiveStockStore();

/**
 * Free stock of one offer: whichever reading is newer by server time, the live one or the one
 * from the list. A live value is not always fresher: a list re-fetched after a reservation's
 * window ended (but before the sweeper released it) already counts those units as free, while
 * the last live event predates that. The snapshot is a plain number, so React re-renders the
 * card only when the shown value changes.
 */
export function useLiveStock(offerId: string, fromList: StockReading): number {
  return useSyncExternalStore(
    (listener) => liveStock.subscribe(offerId, listener),
    () => {
      const live = liveStock.get(offerId);
      return live && live.at > fromList.at ? live.available : fromList.available;
    },
  );
}
