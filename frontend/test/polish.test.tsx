import { act, render, renderHook, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useDelayedFlag } from '../src/lib/useDelayedFlag';
import * as stockStore from '../src/live/stockStore';
import { HighlightedName } from '../src/offers/HighlightedName';
import { OffersPage } from '../src/offers/OffersPage';
import { deferred, makeOffer, mockFetch, mockIntersectionObserver, offerJson, renderApp, T0 } from './storeHarness';

// Counts renders of every card's live parts: each OfferCard render calls useLiveStock.
vi.mock('../src/live/stockStore', async (importOriginal) => {
  const original = await importOriginal<typeof import('../src/live/stockStore')>();
  return { ...original, useLiveStock: vi.fn(original.useLiveStock) };
});
const cardRenders = () => vi.mocked(stockStore.useLiveStock).mock.calls.length;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.mocked(stockStore.useLiveStock).mockClear();
});

type Page = { status: number; body: unknown };
const page = (offers: ReturnType<typeof makeOffer>[], match: 'exact' | 'similar' = 'exact'): Page => ({
  status: 200,
  body: { offers: offers.map(offerJson), nextCursor: null, match, serverTime: T0.toISOString() },
});

describe('useDelayedFlag', () => {
  it('never shows for work shorter than the delay', () => {
    vi.useFakeTimers();
    const { result, rerender } = renderHook(({ on }) => useDelayedFlag(on), { initialProps: { on: true } });
    act(() => vi.advanceTimersByTime(140));
    rerender({ on: false });
    act(() => vi.advanceTimersByTime(1_000));
    expect(result.current).toBe(false);
  });

  it('shows after 150 ms and then stays at least 300 ms', () => {
    vi.useFakeTimers();
    const { result, rerender } = renderHook(({ on }) => useDelayedFlag(on), { initialProps: { on: true } });
    act(() => vi.advanceTimersByTime(150));
    expect(result.current).toBe(true);
    act(() => vi.advanceTimersByTime(20));
    rerender({ on: false }); // work finished 20 ms after it appeared
    act(() => vi.advanceTimersByTime(279));
    expect(result.current).toBe(true);
    act(() => vi.advanceTimersByTime(1));
    expect(result.current).toBe(false);
  });
});

describe('highlighting the match', () => {
  it('marks every case-insensitive occurrence, matching literally', () => {
    const { container } = render(<HighlightedName name="BMW M3 Line-up (M3 E46)" query="m3" />);
    expect([...container.querySelectorAll('mark')].map((m) => m.textContent)).toEqual(['M3', 'M3']);
    expect(container).toHaveTextContent('BMW M3 Line-up (M3 E46)');
  });

  it('treats regex characters as plain text', () => {
    const { container } = render(<HighlightedName name="Pack (limited)" query="(lim" />);
    expect(container.querySelector('mark')?.textContent).toBe('(lim');
  });
});

describe('offer list: smooth filter changes (regression for the flash on "Live now only")', () => {
  it('keeps the same cards (same DOM nodes, no re-render, no skeletons) while new results load', async () => {
    mockIntersectionObserver();
    const live = makeOffer({ name: 'Live car' });
    const upcoming = makeOffer({ name: 'Upcoming car', opensAt: new Date(T0.getTime() + 600_000), status: 'upcoming' });
    const second = deferred<Page>();
    mockFetch((url) => {
      if (url.pathname !== '/api/offers') return undefined;
      return url.searchParams.get('live') === 'true' ? second.promise : page([live, upcoming]);
    });
    renderApp([{ path: '/offers', element: <OffersPage /> }], { at: '/offers' });
    const liveCardBefore = (await screen.findByText('Live car')).closest('article');
    await waitFor(() => expect(screen.getByTestId('offer-grid')).toHaveAttribute('aria-busy', 'false'));
    const rendersBefore = cardRenders();

    await userEvent.click(screen.getByLabelText('Live now only'));
    // Waiting for the response: both old cards are still there, untouched.
    await new Promise((r) => setTimeout(r, 400)); // past the cue delay
    expect(screen.getByText('Upcoming car')).toBeInTheDocument();
    expect(screen.queryAllByTestId('offer-skeleton')).toHaveLength(0);
    expect(screen.getByTestId('offer-grid')).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByTestId('offer-grid').className).toContain('opacity-60');
    expect(cardRenders()).toBe(rendersBefore);

    // The new results arrive: the card that stays keeps its DOM node (not remounted).
    second.resolve(page([live]));
    await waitFor(() => expect(screen.queryByText('Upcoming car')).toBeNull());
    expect(screen.getByText('Live car').closest('article')).toBe(liveCardBefore);
  });

  it('a fast response never flashes skeletons, the update cue or the search spinner', async () => {
    mockIntersectionObserver();
    mockFetch((url) => (url.pathname === '/api/offers' ? page([makeOffer({ name: 'BMW M3 E46' })]) : undefined));
    const seen = new Set<string>();
    const observer = new MutationObserver(() => {
      if (document.querySelector('[data-testid=offer-skeleton]')) seen.add('skeleton');
      if (document.querySelector('[data-testid=search-spinner]')) seen.add('spinner');
      if (document.querySelector('[data-testid=offer-grid].opacity-60')) seen.add('dimmed');
    });
    observer.observe(document.body, { subtree: true, childList: true, attributes: true });
    renderApp([{ path: '/offers', element: <OffersPage /> }], { at: '/offers' });
    await screen.findByText('BMW M3 E46');
    await userEvent.type(screen.getByLabelText('Search by name'), 'M3');
    await userEvent.click(screen.getByLabelText('Live now only'));
    await new Promise((r) => setTimeout(r, 700));
    observer.disconnect();
    expect([...seen]).toEqual([]);
  });

  it('shows the search spinner for a slow search', async () => {
    mockIntersectionObserver();
    const slow = deferred<Page>();
    mockFetch((url) => (url.searchParams.get('q') ? slow.promise : page([makeOffer()])));
    renderApp([{ path: '/offers', element: <OffersPage /> }], { at: '/offers' });
    await userEvent.type(screen.getByLabelText('Search by name'), 'slow');
    expect(await screen.findByTestId('search-spinner', {}, { timeout: 1_500 })).toBeInTheDocument();
    slow.resolve(page([]));
    await waitFor(() => expect(screen.queryByTestId('search-spinner')).toBeNull());
  });

  it('Esc clears the search at once', async () => {
    mockIntersectionObserver();
    mockFetch(() => page([makeOffer({ name: 'BMW M3 E46' })]));
    const { router } = renderApp([{ path: '/offers', element: <OffersPage /> }], { at: '/offers?q=m3' });
    const input = screen.getByLabelText('Search by name');
    expect(input).toHaveValue('m3');
    await userEvent.type(input, '{Escape}');
    expect(input).toHaveValue('');
    expect(router.state.location.search).toBe('');
  });

  it('does not mark the previous results with a new search while the new ones load', async () => {
    mockIntersectionObserver();
    const slow = deferred<Page>();
    mockFetch((url) => (url.searchParams.get('q') === 'e46' ? slow.promise : page([makeOffer({ name: 'BMW M3 E46' })])));
    const { router } = renderApp([{ path: '/offers', element: <OffersPage /> }], { at: '/offers' });
    await screen.findByText('BMW M3 E46');

    await act(() => router.navigate('/offers?q=e46'));
    expect(document.querySelector('mark')).toBeNull(); // old results, not yet the answer to "e46"
    slow.resolve(page([makeOffer({ name: 'BMW M3 E46' })]));
    expect((await screen.findByText('E46')).tagName).toBe('MARK');
  });

  it('highlights exact matches, and labels "did you mean" results without highlighting', async () => {
    mockIntersectionObserver();
    mockFetch((url) =>
      url.searchParams.get('q') === 'porshe'
        ? page([makeOffer({ name: 'Porsche 911 930' })], 'similar')
        : page([makeOffer({ name: 'BMW M3 E46' })]),
    );
    const { router } = renderApp([{ path: '/offers', element: <OffersPage /> }], { at: '/offers?q=m3' });
    expect((await screen.findByText('M3')).tagName).toBe('MARK');

    await act(() => router.navigate('/offers?q=porshe'));
    expect(await screen.findByText(/No exact matches for “porshe”/)).toBeInTheDocument();
    expect(screen.getByText('Did you mean:')).toBeInTheDocument();
    expect(document.querySelector('mark')).toBeNull();
  });
});
