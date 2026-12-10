import { act, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resetServerClock } from '../src/lib/serverClock';
import { liveStock } from '../src/live/stockStore';
import { HomePage } from '../src/pages/HomePage';
import { makeOffer, mockFetch, offerJson, renderApp, T0 } from './storeHarness';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  resetServerClock();
  act(() => liveStock.clear());
});

const routes = [{ path: '/', element: <HomePage /> }];
/** One API page, stamped with the current (possibly fake) time: the client syncs its clock to it. */
const page = (offers: ReturnType<typeof makeOffer>[]) => ({
  status: 200,
  body: { offers: offers.map(offerJson), nextCursor: null, match: 'exact', serverTime: new Date(Date.now()).toISOString() },
});

describe('home page storefront', () => {
  it('game tiles, then "Live now" and "Opening soon" with four cards each from small queries, then All drops', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(T0);
    resetServerClock(() => Date.now());
    const live = Array.from({ length: 4 }, (_, i) => makeOffer({ name: `Live ${i}` }));
    const soon = Array.from({ length: 4 }, (_, i) =>
      makeOffer({ name: `Soon ${i}`, status: 'upcoming', opensAt: new Date(T0.getTime() + (i + 1) * 60_000) }),
    );
    const calls = mockFetch((url) => {
      if (url.pathname !== '/api/offers') return undefined;
      return url.searchParams.get('live') === 'true' ? page(live) : page(soon);
    });
    renderApp(routes, { at: '/' });

    expect(screen.getByRole('link', { name: /Street Kings/ })).toHaveAttribute('href', '/offers?game=street-kings');
    const liveShelf = screen.getByRole('region', { name: 'Live now' });
    const soonShelf = screen.getByRole('region', { name: 'Opening soon' });
    expect(await within(liveShelf).findAllByRole('article')).toHaveLength(4);
    expect(await within(soonShelf).findAllByRole('article')).toHaveLength(4);
    // The same cards: a live one can be reserved, an upcoming one counts down.
    expect(within(liveShelf).getAllByText('Log in to reserve')).toHaveLength(4);
    expect(within(soonShelf).getByRole('article', { name: 'Soon 0' })).toHaveTextContent('Opens in 1:00');

    // "Live now" asks only for drops that can still be bought.
    expect(calls.map((c) => c.url.search).sort()).toEqual(['?live=true&inStock=true&limit=4', '?upcoming=true&limit=4']);
    expect(screen.getByRole('link', { name: 'All drops' })).toHaveAttribute('href', '/offers');
  });

  it('when the nearest drop opens, the shelves re-read (it moves to "Live now")', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
    resetServerClock(() => Date.now());
    const opening = makeOffer({ name: 'Opening', status: 'upcoming', opensAt: new Date(T0.getTime() + 2_000) });
    let opened = false;
    const calls = mockFetch((url) => {
      if (url.pathname !== '/api/offers') return undefined;
      const isLive = url.searchParams.get('live') === 'true';
      if (!opened) return isLive ? page([]) : page([opening]);
      return isLive ? page([{ ...opening, status: 'live' }]) : page([]);
    });
    renderApp(routes, { at: '/' });
    await vi.waitFor(() => expect(screen.getByText('Nothing is on sale right now.')).toBeInTheDocument());
    expect(calls).toHaveLength(2);

    opened = true;
    await act(async () => vi.advanceTimersByTime(2_100));
    await vi.waitFor(() =>
      expect(within(screen.getByRole('region', { name: 'Live now' })).getByRole('article', { name: 'Opening' })).toBeInTheDocument(),
    );
    expect(screen.getByText('No drops are scheduled yet.')).toBeInTheDocument();
    expect(calls).toHaveLength(4);
  });
});
