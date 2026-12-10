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
  set(key: string, value: V): void {
    if (Object.is(this.values.get(key), value)) return;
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

export const liveStock = new KeyedStore<number>();

/** Free stock of one offer: the live value if one arrived, else the value from the list. */
export function useLiveStock(offerId: string, fromList: number): number {
  return useSyncExternalStore(
    (listener) => liveStock.subscribe(offerId, listener),
    () => liveStock.get(offerId) ?? fromList,
  );
}
