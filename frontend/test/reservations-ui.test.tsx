import { QueryClientProvider, type QueryClient } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Profiler } from 'react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createQueryClient } from '../src/app/App';
import { queryKeys } from '../src/api/queries';
import type { ActiveReservation, MyReservations } from '../src/api/schemas';
import { resetServerClock } from '../src/lib/serverClock';
import { liveStock } from '../src/live/stockStore';
import { OfferCard } from '../src/offers/OfferCard';
import { PurchasesPage } from '../src/purchases/PurchasesPage';
import { Header } from '../src/ui/Header';
import { ALICE, GAME, makeOffer, mockFetch, mockIntersectionObserver, T0 } from './storeHarness';

const MIN = 60_000;

function held(offerId: string, patch: Partial<ActiveReservation> = {}): ActiveReservation {
  return {
    id: `9a1c2a54-3b1e-4c8a-9d2f-${offerId.slice(-12)}`,
    offerId,
    offerName: 'Held car',
    category: 'skin',
    imageUrl: null,
    gameName: GAME.name,
    quantity: 2,
    amountCents: 2998,
    coins: null,
    expiresAt: new Date(T0.getTime() + 4 * MIN),
    ...patch,
  };
}

const mine = (patch: Partial<MyReservations> = {}): MyReservations => ({
  reservations: [],
  ownedUnits: [],
  maxUnitsPerOffer: 3,
  serverTime: T0,
  ...patch,
});

/** A client with the session and my reservations already known (fresh, so no fetch). */
function client(data: MyReservations): QueryClient {
  const qc = createQueryClient();
  qc.setQueryData(queryKeys.me, ALICE);
  qc.setQueryData(queryKeys.games, [GAME]);
  qc.setQueryData(queryKeys.myReservations, data);
  return qc;
}

function renderWith(qc: QueryClient, ui: React.ReactNode) {
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/']}>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  // A fixed server clock; tests that move time forward switch to fake timers themselves.
  resetServerClock(() => T0.getTime());
});

/** For tests where time passes: the ticker and the server clock follow fake time. */
function fakeTime() {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  resetServerClock(() => Date.now());
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  resetServerClock();
  act(() => liveStock.clear());
});

describe('offer card with my reservation', () => {
  it('shows "Your reservation: N", the time left and Pay now instead of Reserve; Pay now goes to paying it', async () => {
    const offer = makeOffer();
    const r = held(offer.id);
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    const calls = mockFetch((url, init) =>
      url.pathname === `/api/reservations/${r.id}/checkout` && init?.method === 'POST'
        ? {
            status: 200,
            body: {
              paymentId: '7a1c2a54-3b1e-4c8a-9d2f-0a1b2c3d4e5f',
              amountCents: 2998,
              status: 'pending',
              expiresAt: r.expiresAt.toISOString(),
              payUrl: 'http://localhost:4000/pay/7a1c?sig=x',
              serverTime: T0.toISOString(),
            },
          }
        : undefined,
    );
    renderWith(client(mine({ reservations: [r] })), <OfferCard offer={offer} game={GAME} listAt={T0.getTime()} />);

    expect(screen.getByText('Your reservation: 2')).toBeInTheDocument();
    expect(screen.getByText('4:00')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Reserve/ })).not.toBeInTheDocument();

    await act(async () => fireEvent.click(screen.getByRole('button', { name: `Pay now for 2 of ${offer.name}` })));
    await vi.waitFor(() => expect(assign).toHaveBeenCalledWith('http://localhost:4000/pay/7a1c?sig=x'));
    expect(calls.map((c) => c.url.pathname)).toEqual([`/api/reservations/${r.id}/checkout`]);
  });

  it('turns back into Reserve the second the window ends', async () => {
    fakeTime();
    const offer = makeOffer();
    mockFetch((url) => (url.pathname === '/api/me/reservations' ? { status: 200, body: { ...mine(), serverTime: T0.toISOString() } } : undefined));
    renderWith(
      client(mine({ reservations: [held(offer.id, { expiresAt: new Date(T0.getTime() + 2_000) })] })),
      <OfferCard offer={offer} game={GAME} listAt={T0.getTime()} />,
    );
    expect(screen.getByText('Your reservation: 2')).toBeInTheDocument();
    await act(async () => vi.advanceTimersByTime(2_100));
    expect(screen.queryByText('Your reservation: 2')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: `Reserve 1 of ${offer.name}` })).toBeInTheDocument();
  });

  it('follows the list: when the reservation is paid (gone from the list) the card shows Reserve again', async () => {
    const offer = makeOffer();
    const qc = client(mine({ reservations: [held(offer.id)] }));
    renderWith(qc, <OfferCard offer={offer} game={GAME} listAt={T0.getTime()} />);
    expect(screen.getByText('Your reservation: 2')).toBeInTheDocument();
    act(() => qc.setQueryData(queryKeys.myReservations, mine({ ownedUnits: [{ offerId: offer.id, units: 2 }] })));
    // 2 owned: only 1 more can be reserved.
    expect(within(await screen.findByLabelText(`Quantity of ${offer.name}`)).getAllByRole('option').map((o) => o.textContent)).toEqual(['1']);
  });

  it('a change to another offer’s reservation does not re-render this card', async () => {
    const a = makeOffer();
    const b = makeOffer();
    const qc = client(mine({ reservations: [held(b.id)] }));
    const commits: Record<string, number> = {};
    renderWith(
      qc,
      [a, b].map((o) => (
        <Profiler key={o.id} id={o.id} onRender={(id) => (commits[id] = (commits[id] ?? 0) + 1)}>
          <OfferCard offer={o} game={GAME} listAt={T0.getTime()} />
        </Profiler>
      )),
    );
    const before = commits[a.id];
    act(() => qc.setQueryData(queryKeys.myReservations, mine({ reservations: [held(b.id, { quantity: 1 })] })));
    expect(await screen.findByText('Your reservation: 1')).toBeInTheDocument();
    expect(commits[a.id]).toBe(before);
  });
});

describe('per-player limit on the card', () => {
  it('caps the quantity picker at what is left for me, and says so at the limit', async () => {
    const offer = makeOffer({ available: 10 });
    const qc = client(mine({ ownedUnits: [{ offerId: offer.id, units: 1 }] }));
    renderWith(qc, <OfferCard offer={offer} game={GAME} listAt={T0.getTime()} />);
    expect(within(screen.getByLabelText(`Quantity of ${offer.name}`)).getAllByRole('option')).toHaveLength(2);

    act(() => qc.setQueryData(queryKeys.myReservations, mine({ ownedUnits: [{ offerId: offer.id, units: 3 }] })));
    expect(await screen.findByText('You own the maximum of this drop (3).')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Reserve/ })).not.toBeInTheDocument();
  });

  it('shows a clear error when the server refuses over the limit, and re-reads my units', async () => {
    const offer = makeOffer();
    const calls = mockFetch((url, init) => {
      if (url.pathname === `/api/offers/${offer.id}/reservations` && init?.method === 'POST') {
        return { status: 409, body: { error: 'LIMIT_REACHED', remaining: 1 } };
      }
      if (url.pathname === '/api/me/reservations') {
        return { status: 200, body: { ...mine({ ownedUnits: [{ offerId: offer.id, units: 2 }] }), serverTime: T0.toISOString() } };
      }
      return undefined;
    });
    renderWith(client(mine()), <OfferCard offer={offer} game={GAME} listAt={T0.getTime()} />);
    fireEvent.change(screen.getByLabelText(`Quantity of ${offer.name}`), { target: { value: '3' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: `Reserve 3 of ${offer.name}` })));
    expect(await screen.findByRole('alert')).toHaveTextContent('You can own at most 3 units of one drop: 1 more for you.');
    await vi.waitFor(() => expect(calls.some((c) => c.url.pathname === '/api/me/reservations')).toBe(true));
    await vi.waitFor(() =>
      expect(within(screen.getByLabelText(`Quantity of ${offer.name}`)).getAllByRole('option')).toHaveLength(1),
    );
  });
});

describe('My purchases: active reservations, and the header counter', () => {
  it('lists my reservations above the purchases; one leaves by itself when its timer runs out', async () => {
    fakeTime();
    mockIntersectionObserver();
    const first = held('6f1c2a54-3b1e-4c8a-9d2f-000000000101', { offerName: 'Ends soon', expiresAt: new Date(T0.getTime() + 2_000) });
    const second = held('6f1c2a54-3b1e-4c8a-9d2f-000000000102', { offerName: 'Ends later', quantity: 1, amountCents: 1499 });
    const calls = mockFetch((url) => {
      if (url.pathname === '/api/me/purchases') return { status: 200, body: { purchases: [], nextCursor: null } };
      if (url.pathname === '/api/me/reservations') {
        return {
          status: 200,
          body: {
            ...mine(),
            reservations: [{ ...second, expiresAt: second.expiresAt.toISOString() }],
            serverTime: new Date().toISOString(),
          },
        };
      }
      return undefined;
    });
    renderWith(
      client(mine({ reservations: [first, second] })),
      <>
        <Header />
        <PurchasesPage />
      </>,
    );

    const block = screen.getByRole('region', { name: 'Active reservations' });
    expect(within(block).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      expect.stringMatching(/Ends soon.*2 ×.*\$29\.98.*Ends in 0:02/),
      expect.stringMatching(/Ends later.*1 ×.*\$14\.99.*Ends in 4:00/),
    ]);
    expect(within(block).getByRole('button', { name: 'Pay for 2 of Ends soon' })).toBeInTheDocument();
    const nav = screen.getByRole('link', { name: /purchases/i });
    expect(nav).toHaveTextContent('2 active reservations');

    await act(async () => vi.advanceTimersByTime(2_100));
    expect(within(block).getAllByRole('listitem')).toHaveLength(1);
    expect(block).not.toHaveTextContent('Ends soon');
    expect(nav).toHaveTextContent('1 active reservation');
    // And the list is re-read from the server.
    await vi.waitFor(() => expect(calls.some((c) => c.url.pathname === '/api/me/reservations')).toBe(true));
  });

  it('no block and no counter without active reservations', async () => {
    mockIntersectionObserver();
    mockFetch((url) => (url.pathname === '/api/me/purchases' ? { status: 200, body: { purchases: [], nextCursor: null } } : undefined));
    renderWith(
      client(mine()),
      <>
        <Header />
        <PurchasesPage />
      </>,
    );
    expect(await screen.findByText(/No purchases yet/)).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Active reservations' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /purchases/i })).not.toHaveTextContent(/active/);
  });
});
