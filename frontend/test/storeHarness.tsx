import { QueryClientProvider, type QueryClient } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { vi } from 'vitest';
import { createQueryClient } from '../src/app/App';
import { queryKeys } from '../src/api/queries';
import type { Game, Offer, Player } from '../src/api/schemas';

export const T0 = new Date('2026-12-10T12:00:00.000Z');

export const ALICE: Player = { id: '0b1c2a54-3b1e-4c8a-9d2f-0a1b2c3d4e5f', username: 'alice', displayName: 'Alice', role: 'player' };

export const GAME: Game = {
  id: 'street-kings',
  name: 'Street Kings',
  coverUrl: '/images/games/street-kings-tile.jpg',
  logoUrl: '/images/games/street-kings-logo.svg',
  backdropUrl: '/images/games/street-kings-backdrop.jpg',
  coinUrl: '/images/games/street-kings-coin.svg',
};

let n = 0;
export function makeOffer(patch: Partial<Offer> = {}): Offer {
  n++;
  return {
    id: `6f1c2a54-3b1e-4c8a-9d2f-${String(n).padStart(12, '0')}`,
    gameId: GAME.id,
    gameName: GAME.name,
    name: `Car ${n}`,
    category: 'skin',
    priceCents: 1499,
    imageUrl: '/images/offers/street-kings/car.jpg',
    opensAt: new Date(T0.getTime() - 60_000),
    stock: 10,
    available: 10,
    status: 'live',
    coins: null,
    ...patch,
  };
}

/** JSON form of an offer as the API sends it. */
export const offerJson = (o: Offer) => ({ ...o, opensAt: o.opensAt.toISOString() });

type Reply = { status: number; body?: unknown } | undefined;
/** May return a promise, so a test can hold a response back and release it later. */
export type Handler = (url: URL, init: RequestInit | undefined) => Reply | Promise<Reply>;

/** A promise the test resolves when it wants the response to arrive. */
export function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

/** fetch stub that routes by URL; unmatched requests fail the test loudly. */
export function mockFetch(handler: Handler) {
  const calls: Array<{ url: URL; init?: RequestInit }> = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      const url = new URL(input, 'http://localhost');
      calls.push({ url, init });
      const r = await handler(url, init);
      if (!r) throw new Error(`Unexpected request: ${init?.method ?? 'GET'} ${url.pathname}${url.search}`);
      return new Response(r.body === undefined ? null : JSON.stringify(r.body), { status: r.status });
    }),
  );
  return calls;
}

/** Renders routes with a fresh query client; `me` and games are pre-seeded. */
export function renderApp(
  routes: Array<{ path: string; element: ReactElement }>,
  opts: { at: string; me?: Player | null; qc?: QueryClient },
) {
  const qc = opts.qc ?? createQueryClient();
  qc.setQueryData(queryKeys.me, opts.me ?? null);
  qc.setQueryData(queryKeys.games, [GAME]);
  const router = createMemoryRouter(routes, { initialEntries: [opts.at] });
  render(
    <QueryClientProvider client={qc}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { qc, router };
}

/** Captures IntersectionObserver callbacks so tests can "scroll" to the sentinel. */
export function mockIntersectionObserver() {
  const callbacks: Array<(entries: Array<{ isIntersecting: boolean }>) => void> = [];
  class FakeObserver {
    constructor(cb: (entries: Array<{ isIntersecting: boolean }>) => void) {
      callbacks.push(cb);
    }
    observe() {}
    disconnect() {}
    unobserve() {}
  }
  vi.stubGlobal('IntersectionObserver', FakeObserver);
  return { reach: () => callbacks.at(-1)?.([{ isIntersecting: true }]) };
}
