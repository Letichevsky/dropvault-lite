import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Profiler } from 'react';
import { MemoryRouter } from 'react-router';
import { QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createQueryClient } from '../src/app/App';
import { queryKeys } from '../src/api/queries';
import { resetServerClock } from '../src/lib/serverClock';
import { liveStock } from '../src/live/stockStore';
import { coinCount, CoinFan } from '../src/offers/CoinFan';
import { EMPTY_FILTERS, filtersToApiQuery, parseFilters } from '../src/offers/filters';
import { OfferCard } from '../src/offers/OfferCard';
import { OffersPage } from '../src/offers/OffersPage';
import { PaymentReturnPage } from '../src/payments/PaymentReturnPage';
import { PurchasesPage } from '../src/purchases/PurchasesPage';
import { ReservationPage } from '../src/reservations/ReservationPage';
import { ALICE, deferred, GAME, makeOffer, mockFetch, mockIntersectionObserver, offerJson, renderApp, T0 } from './storeHarness';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  resetServerClock();
  act(() => liveStock.clear());
});

describe('filters in the URL', () => {
  it('ignores invalid values instead of breaking the page', () => {
    expect(parseFilters(new URLSearchParams('category=cars&game=../x&from=yesterday&live=yes'))).toEqual(EMPTY_FILTERS);
  });

  it('sends calendar days as the player’s own day boundaries, and drops an inverted range', () => {
    const q = new URLSearchParams(filtersToApiQuery({ ...EMPTY_FILTERS, from: '2026-12-10', to: '2026-12-11' }));
    expect(q.get('opensFrom')).toBe(new Date('2026-12-10T00:00:00').toISOString());
    expect(q.get('opensTo')).toBe(new Date('2026-12-11T23:59:59.999').toISOString());
    const inverted = new URLSearchParams(filtersToApiQuery({ ...EMPTY_FILTERS, from: '2026-12-12', to: '2026-12-11' }));
    expect(inverted.has('opensFrom')).toBe(false);
  });
});

describe('coin pack art', () => {
  it('shows more coins for bigger packs, up to 7, from the amount (not the name)', () => {
    expect([500, 1200, 2500, 6500, 14000].map(coinCount)).toEqual([1, 2, 3, 5, 7]);
  });

  it('every coin is the same image file, and the amount is shown', () => {
    const { container } = render(<CoinFan coinUrl={GAME.coinUrl} coins={14000} />);
    const coins = within(screen.getByTestId('coin-fan')).getAllByRole('presentation', { hidden: true });
    expect(coins).toHaveLength(7);
    expect(new Set(coins.map((c) => c.getAttribute('src')))).toEqual(new Set([GAME.coinUrl]));
    expect(container).toHaveTextContent('14,000');
  });
});

describe('offer card', () => {
  function renderCard(offer = makeOffer(), me = ALICE as typeof ALICE | null, listAt = T0.getTime()) {
    const qc = createQueryClient();
    qc.setQueryData(queryKeys.me, me);
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/offers']}>
          <OfferCard offer={offer} game={GAME} listAt={listAt} />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    return offer;
  }

  it('marks the game with its logo, never with its coin', () => {
    renderCard(makeOffer({ category: 'bundle', coins: 1000 }));
    expect(screen.getByRole('img', { name: 'Street Kings' })).toHaveAttribute('src', GAME.logoUrl);
    // The coin appears only inside the bonus badge.
    expect(screen.getByText('Bonus: 1,000 coins')).toBeInTheDocument();
  });

  it('an upcoming drop shows a countdown, cannot be reserved, and opens by itself', () => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
    resetServerClock(() => Date.now());
    renderCard(makeOffer({ opensAt: new Date(T0.getTime() + 3_000), status: 'upcoming' }));
    expect(screen.getByText(/Opens in/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Reserve/ })).toBeNull();
    act(() => vi.advanceTimersByTime(3_100));
    expect(screen.getByRole('button', { name: /Reserve 1 of/ })).toBeInTheDocument();
  });

  it('asks a logged-out player to log in, returning to the list', () => {
    renderCard(makeOffer(), null);
    expect(screen.getByRole('link', { name: 'Log in to reserve' })).toHaveAttribute('href', '/login?next=%2Foffers');
  });

  it('turns sold out when a live event says so', () => {
    const offer = renderCard();
    act(() => liveStock.update(offer.id, { available: 0, at: T0.getTime() + 1 }));
    expect(screen.getAllByText('Sold out').length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: /Reserve/ })).toBeNull();
  });

  it('offers at most 3 units, and never more than are left', () => {
    renderCard(makeOffer({ available: 2 }));
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['1', '2']);
  });

  it('ALREADY_RESERVED links to the reservation the player holds', async () => {
    const reservationId = '9a1c2a54-3b1e-4c8a-9d2f-0a1b2c3d4e5f';
    mockFetch(() => ({ status: 409, body: { error: 'ALREADY_RESERVED', reservationId } }));
    renderCard();
    await userEvent.click(screen.getByRole('button', { name: /Reserve/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('You already hold this drop.');
    expect(screen.getByRole('link', { name: 'Go to your reservation' })).toHaveAttribute('href', `/reservations/${reservationId}`);
  });

  it('SOLD_OUT from the server is explained', async () => {
    mockFetch(() => ({ status: 409, body: { error: 'SOLD_OUT' } }));
    renderCard();
    await userEvent.click(screen.getByRole('button', { name: /Reserve/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Sold out: someone was faster.');
  });

  it('a stock event re-renders only the card of that offer', () => {
    const offers = [makeOffer(), makeOffer(), makeOffer()];
    const commits: Record<string, number> = {};
    const qc = createQueryClient();
    qc.setQueryData(queryKeys.me, ALICE);
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          {offers.map((o) => (
            <Profiler key={o.id} id={o.id} onRender={(id) => (commits[id] = (commits[id] ?? 0) + 1)}>
              <OfferCard offer={o} game={GAME} listAt={T0.getTime()} />
            </Profiler>
          ))}
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const before = { ...commits };
    act(() => liveStock.update(offers[1]!.id, { available: 3, at: T0.getTime() + 1 }));
    expect(commits[offers[0]!.id]).toBe(before[offers[0]!.id]);
    expect(commits[offers[2]!.id]).toBe(before[offers[2]!.id]);
    expect(commits[offers[1]!.id]).toBeGreaterThan(before[offers[1]!.id]!);
  });
});

describe('offer list page', () => {
  const page = (offers: ReturnType<typeof makeOffer>[], nextCursor: string | null) => ({
    status: 200,
    body: { offers: offers.map(offerJson), nextCursor, serverTime: T0.toISOString() },
  });

  it('a slow first load shows skeletons that match the page, then the cards; next page by cursor', async () => {
    const io = mockIntersectionObserver();
    const first = Array.from({ length: 12 }, () => makeOffer());
    const second = [makeOffer({ name: 'Last car' })];
    const firstPage = deferred<ReturnType<typeof page>>();
    const calls = mockFetch((url) => {
      if (url.pathname !== '/api/offers') return undefined;
      return url.searchParams.get('cursor') === 'c1' ? page(second, null) : firstPage.promise;
    });
    renderApp([{ path: '/offers', element: <OffersPage /> }], { at: '/offers' });
    // Not instantly (no flash for fast answers), but after the delay.
    expect(screen.queryAllByTestId('offer-skeleton')).toHaveLength(0);
    expect(await screen.findAllByTestId('offer-skeleton')).toHaveLength(12);
    firstPage.resolve(page(first, 'c1'));
    expect(await screen.findByText(first[0]!.name)).toBeInTheDocument();
    expect(screen.queryAllByTestId('offer-skeleton')).toHaveLength(0);

    act(() => io.reach());
    expect(await screen.findByText('Last car')).toBeInTheDocument();
    const offerCalls = calls.filter((c) => c.url.pathname === '/api/offers');
    expect(offerCalls.map((c) => c.url.searchParams.get('cursor'))).toEqual([null, 'c1']);
    expect(offerCalls[0]!.url.searchParams.get('limit')).toBe('12');
  });

  it('keeps filters in the URL and sends them to the API', async () => {
    mockIntersectionObserver();
    const calls = mockFetch((url) => (url.pathname === '/api/offers' ? page([], null) : undefined));
    const { router } = renderApp([{ path: '/offers', element: <OffersPage /> }], { at: '/offers?game=street-kings' });
    expect(await screen.findByText('No drops match these filters.')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('radio', { name: 'Bundles' }));
    await waitFor(() => expect(router.state.location.search).toBe('?game=street-kings&category=bundle'));
    await userEvent.type(screen.getByLabelText('Search by name'), 'M3');
    await waitFor(() => expect(router.state.location.search).toContain('q=M3'), { timeout: 2_000 });
    await waitFor(() => {
      const last = calls.filter((c) => c.url.pathname === '/api/offers').at(-1)!;
      expect(Object.fromEntries(last.url.searchParams)).toMatchObject({ game: 'street-kings', category: 'bundle', q: 'M3' });
    });
  });
});

describe('reservation page', () => {
  const reservation = (patch: Record<string, unknown> = {}) => ({
    status: 200,
    body: {
      reservation: {
        id: '9a1c2a54-3b1e-4c8a-9d2f-0a1b2c3d4e5f',
        offerId: '6f1c2a54-3b1e-4c8a-9d2f-0a1b2c3d4e5f',
        offerName: 'BMW M3 E46',
        quantity: 2,
        status: 'active',
        expiresAt: new Date(T0.getTime() + 300_000).toISOString(),
        payment: null,
        ...patch,
      },
      serverTime: T0.toISOString(),
    },
  });
  const at = '/reservations/9a1c2a54-3b1e-4c8a-9d2f-0a1b2c3d4e5f';
  const routes = [{ path: '/reservations/:id', element: <ReservationPage /> }];

  it('a declined payment can be retried; paying sends the browser to the provider', async () => {
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    mockFetch((url, init) => {
      if (url.pathname.endsWith('/checkout') && init?.method === 'POST')
        return {
          status: 200,
          body: {
            paymentId: '7a1c2a54-3b1e-4c8a-9d2f-0a1b2c3d4e5f',
            amountCents: 2998,
            status: 'failed',
            expiresAt: new Date(T0.getTime() + 300_000).toISOString(),
            payUrl: 'http://localhost:4000/pay/7a1c?sig=x',
            serverTime: T0.toISOString(),
          },
        };
      return reservation({ payment: { id: '7a1c2a54-3b1e-4c8a-9d2f-0a1b2c3d4e5f', status: 'failed' } });
    });
    renderApp(routes, { at, me: ALICE });
    expect(await screen.findByText(/payment was declined/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Try paying again' }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('http://localhost:4000/pay/7a1c?sig=x'));
  });

  it('shows the reservation as expired the moment its window ends, before the server says so', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(T0);
    resetServerClock(() => Date.now());
    mockFetch(() => reservation({ expiresAt: new Date(T0.getTime() + 2_000).toISOString() }));
    renderApp(routes, { at, me: ALICE });
    expect(await screen.findByRole('button', { name: 'Pay now' })).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(2_100));
    expect(await screen.findByText(/reservation expired/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Pay now' })).toBeNull();
  });

  it('paid after the window but units were still free: shows the confirmed purchase, not "expired"', async () => {
    mockFetch(() =>
      reservation({
        status: 'expired',
        expiresAt: new Date(T0.getTime() - 60_000).toISOString(),
        payment: { id: '7a1c2a54-3b1e-4c8a-9d2f-0a1b2c3d4e5f', status: 'succeeded' },
        order: { id: '8a1c2a54-3b1e-4c8a-9d2f-0a1b2c3d4e5f', status: 'confirmed' },
      }),
    );
    renderApp(routes, { at, me: ALICE });
    expect(await screen.findByText('Paid. Your purchase is confirmed.')).toBeInTheDocument();
    expect(screen.queryByText(/reservation expired/i)).toBeNull();
    expect(screen.queryByText(/went back to stock/i)).toBeNull();
  });

  it('paid after the window and refused: shows the refund text, not "expired"', async () => {
    mockFetch(() =>
      reservation({
        status: 'expired',
        expiresAt: new Date(T0.getTime() - 60_000).toISOString(),
        payment: { id: '7a1c2a54-3b1e-4c8a-9d2f-0a1b2c3d4e5f', status: 'succeeded' },
        order: { id: '8a1c2a54-3b1e-4c8a-9d2f-0a1b2c3d4e5f', status: 'refund_required' },
      }),
    );
    renderApp(routes, { at, me: ALICE });
    expect(await screen.findByText(/a refund is due/)).toHaveTextContent('over the limit of 3 units per drop');
    expect(screen.queryByText(/went back to stock/i)).toBeNull();
  });

  it('a checkout refused because the window ended is explained', async () => {
    mockFetch((url, init) =>
      init?.method === 'POST' ? { status: 409, body: { error: 'RESERVATION_EXPIRED' } } : reservation(),
    );
    renderApp(routes, { at, me: ALICE });
    await userEvent.click(await screen.findByRole('button', { name: 'Pay now' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Your reservation expired.');
  });
});

describe('payment return page', () => {
  const paymentId = '7a1c2a54-3b1e-4c8a-9d2f-0a1b2c3d4e5f';
  const payment = (status: string, order: unknown) => ({
    status: 200,
    body: { payment: { id: paymentId, status, reservationId: '9a1c2a54-3b1e-4c8a-9d2f-0a1b2c3d4e5f', order } },
  });
  const routes = [{ path: '/checkout/return', element: <PaymentReturnPage /> }];

  it('does not trust the redirect: waits, then shows the confirmation the webhook produced', async () => {
    mockFetch(() => payment('pending', null));
    const { qc } = renderApp(routes, { at: `/checkout/return?payment_id=${paymentId}&redirect_status=succeeded`, me: ALICE });
    expect(await screen.findByText('Waiting for confirmation')).toBeInTheDocument();
    expect(screen.getByText(/Only the provider’s confirmation to the store counts/)).toBeInTheDocument();

    // A live `payment` event lands in the cache.
    act(() =>
      qc.setQueryData(queryKeys.payment(paymentId), {
        id: paymentId,
        status: 'succeeded',
        reservationId: '9a1c2a54-3b1e-4c8a-9d2f-0a1b2c3d4e5f',
        order: { id: paymentId, status: 'confirmed' },
      }),
    );
    expect(await screen.findByText('Purchase confirmed')).toBeInTheDocument();
  });

  it('explains refund_required with both causes: units resold, or over the per-player limit', async () => {
    mockFetch(() => payment('succeeded', { id: paymentId, status: 'refund_required' }));
    renderApp(routes, { at: `/checkout/return?payment_id=${paymentId}`, me: ALICE });
    expect(await screen.findByText('Paid, but no units for this payment')).toBeInTheDocument();
    const text = screen.getByText(/a refund is due/);
    expect(text).toHaveTextContent('sold in the meantime');
    expect(text).toHaveTextContent('over the limit of 3 units per drop');
    expect(screen.queryByText(/sold out/i)).toBeNull();
  });

  it('a declined payment points back to the reservation', async () => {
    mockFetch(() => payment('failed', null));
    renderApp(routes, { at: `/checkout/return?payment_id=${paymentId}`, me: ALICE });
    expect(await screen.findByRole('link', { name: 'Back to your reservation' })).toHaveAttribute(
      'href',
      '/reservations/9a1c2a54-3b1e-4c8a-9d2f-0a1b2c3d4e5f',
    );
  });

  it('rejects a link without a valid payment id', () => {
    mockFetch(() => undefined);
    renderApp(routes, { at: '/checkout/return?payment_id=../../x', me: ALICE });
    expect(screen.getByText('Unknown payment')).toBeInTheDocument();
  });
});

describe('My purchases', () => {
  it('lists offer, quantity, time and status, including refund_required', async () => {
    mockIntersectionObserver();
    const base = { offerId: '6f1c2a54-3b1e-4c8a-9d2f-0a1b2c3d4e5f', gameName: 'Street Kings', amountCents: 2998, coins: null };
    mockFetch(() => ({
      status: 200,
      body: {
        purchases: [
          { ...base, id: '1a1c2a54-3b1e-4c8a-9d2f-0a1b2c3d4e5f', offerName: 'BMW M3 E46', category: 'skin', imageUrl: '/images/a.jpg', quantity: 2, status: 'confirmed', purchasedAt: T0.toISOString() },
          { ...base, id: '2a1c2a54-3b1e-4c8a-9d2f-0a1b2c3d4e5f', offerName: '1200 Nitro Coins', category: 'currency_pack', imageUrl: null, quantity: 1, status: 'refund_required', purchasedAt: T0.toISOString(), coins: 1200 },
        ],
        nextCursor: null,
      },
    }));
    renderApp([{ path: '/purchases', element: <PurchasesPage /> }], { at: '/purchases', me: ALICE });
    expect(await screen.findByText('BMW M3 E46')).toBeInTheDocument();
    expect(screen.getByText('Confirmed')).toBeInTheDocument();
    expect(screen.getByText('Refund required')).toBeInTheDocument();
    expect(screen.getByText(/2 ×/)).toBeInTheDocument();
  });
});
