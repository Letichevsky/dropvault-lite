import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createQueryClient } from '../src/app/App';
import { queryKeys } from '../src/api/queries';
import { LoginPage } from '../src/auth/LoginPage';
import { LiveProvider } from '../src/live/LiveProvider';
import { liveStock } from '../src/live/stockStore';
import { FakeEventSource } from './fakeEventSource';

const ALICE = { id: '0b1c2a54-3b1e-4c8a-9d2f-0a1b2c3d4e5f', username: 'alice', displayName: 'Alice' };
const OFFER_ID = '6f1c2a54-3b1e-4c8a-9d2f-0a1b2c3d4e5f';
const T = '2026-12-10T12:00:00.000Z';

type Route = (url: string, init?: RequestInit) => { status: number; body?: unknown; headers?: Record<string, string> };

function mockApi(route: Route) {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      const r = route(url, init);
      return new Response(r.body === undefined ? null : JSON.stringify(r.body), { status: r.status, headers: r.headers });
    }),
  );
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('login page', () => {
  function renderLogin(qc: QueryClient, next = '/purchases') {
    const router = createMemoryRouter(
      [
        { path: '/login', element: <LoginPage /> },
        { path: '/purchases', element: <p>purchases page</p> },
        { path: '/', element: <p>home page</p> },
      ],
      { initialEntries: [`/login?next=${encodeURIComponent(next)}`] },
    );
    render(
      <QueryClientProvider client={qc}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    );
    return router;
  }

  const fill = async (username: string, password: string) => {
    const user = userEvent.setup();
    if (username) await user.type(screen.getByLabelText('Player name'), username);
    if (password) await user.type(screen.getByLabelText('Password'), password);
    await user.click(screen.getByRole('button', { name: 'Log in' }));
  };

  it('shows hints under the fields, and field errors linked to them on submit', async () => {
    mockApi(() => ({ status: 401, body: { error: 'UNAUTHENTICATED' } }));
    renderLogin(createQueryClient());
    const name = await screen.findByLabelText('Player name');
    expect(name).toHaveAccessibleDescription(/for example alice/i);

    await fill('', '');
    expect(name).toHaveAttribute('aria-invalid', 'true');
    expect(name).toHaveAccessibleDescription(/Enter your player name/);
    expect(screen.getByLabelText('Password')).toHaveAccessibleDescription(/Enter your password/);
  });

  it('wrong password and unknown user get the same single message', async () => {
    mockApi((url) =>
      url.endsWith('/auth/login')
        ? { status: 401, body: { error: 'INVALID_CREDENTIALS', message: 'Invalid username or password' } }
        : { status: 401, body: { error: 'UNAUTHENTICATED' } },
    );
    renderLogin(createQueryClient());
    await screen.findByLabelText('Player name');
    await fill('alice', 'nope');
    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid username or password.');
  });

  it('on 429 explains the lock-out with a countdown and disables the button until it ends', async () => {
    mockApi((url) =>
      url.endsWith('/auth/login')
        ? { status: 429, body: { error: 'TOO_MANY_ATTEMPTS' }, headers: { 'retry-after': '900' } }
        : { status: 401, body: { error: 'UNAUTHENTICATED' } },
    );
    renderLogin(createQueryClient());
    await screen.findByLabelText('Player name');
    await fill('alice', 'nope');
    expect(await screen.findByRole('alert')).toHaveTextContent(/Too many login attempts\. Try again in 15:00/);
    expect(screen.getByRole('button', { name: 'Log in' })).toBeDisabled();
  });

  it('logs in and goes to the page that asked for it', async () => {
    mockApi((url) =>
      url.endsWith('/auth/login') ? { status: 200, body: { player: ALICE } } : { status: 401, body: { error: 'UNAUTHENTICATED' } },
    );
    const qc = createQueryClient();
    const router = renderLogin(qc, '/purchases');
    await screen.findByLabelText('Player name');
    await fill('alice', 'alice-pass');
    await waitFor(() => expect(router.state.location.pathname).toBe('/purchases'));
    expect(qc.getQueryData(queryKeys.me)).toEqual({ ...ALICE, role: 'player' });
  });
});

describe('LiveProvider', () => {
  beforeEach(() => {
    FakeEventSource.reset();
    vi.stubGlobal('EventSource', FakeEventSource);
  });

  function setup(player: typeof ALICE | null) {
    mockApi(() => (player ? { status: 200, body: { player } } : { status: 401, body: { error: 'UNAUTHENTICATED' } }));
    const qc = createQueryClient();
    render(
      <QueryClientProvider client={qc}>
        <LiveProvider>
          <p>app</p>
        </LiveProvider>
      </QueryClientProvider>,
    );
    return qc;
  }

  it('opens one stream once the session is known, and routes stock and payment events', async () => {
    const qc = setup(ALICE);
    await waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));
    const es = FakeEventSource.latest();
    act(() => es.open());

    act(() => es.emit('stock', { offerId: OFFER_ID, available: 4, serverTime: T }));
    expect(liveStock.get(OFFER_ID)).toEqual({ available: 4, at: Date.parse(T) });

    const paymentId = '9a1c2a54-3b1e-4c8a-9d2f-0a1b2c3d4e5f';
    qc.setQueryData(queryKeys.payment(paymentId), { id: paymentId, status: 'pending', reservationId: OFFER_ID, order: null });
    qc.setQueryData(queryKeys.myReservations, { reservations: [], ownedUnits: [], maxUnitsPerOffer: 3, serverTime: new Date(T) });
    act(() =>
      es.emit('payment', { paymentId, status: 'succeeded', order: { id: OFFER_ID, status: 'confirmed' } }),
    );
    expect(qc.getQueryData(queryKeys.payment(paymentId))).toMatchObject({ status: 'succeeded', order: { status: 'confirmed' } });
    // Paid: my reservation leaves the list (card, block, header counter follow).
    expect(qc.getQueryState(queryKeys.myReservations)?.isInvalidated).toBe(true);
    act(() => liveStock.clear());
  });

  it('hello re-fetches offer lists loaded before the stream, and clears stale live stock', async () => {
    const qc = setup(null);
    await waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));
    qc.setQueryData([...queryKeys.offers, 'all'], { pages: [] });
    liveStock.update(OFFER_ID, { available: 1, at: 1 });

    act(() => FakeEventSource.latest().emit('hello', { serverTime: T }));
    expect(qc.getQueryState([...queryKeys.offers, 'all'])?.isInvalidated).toBe(true);
    expect(liveStock.get(OFFER_ID)).toBeUndefined();
  });

  it('a new drop (offer event) re-fetches every offer list, without a reload', async () => {
    const qc = setup(null);
    await waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));
    const es = FakeEventSource.latest();
    act(() => es.emit('hello', { serverTime: T }));
    qc.setQueryData([...queryKeys.offers, 'all'], { pages: [] });
    qc.setQueryData([...queryKeys.offers, 'live'], { pages: [] });
    qc.setQueryData(queryKeys.purchases, { pages: [] });

    act(() => es.emit('offer', { offerId: OFFER_ID, serverTime: T }));
    expect(qc.getQueryState([...queryKeys.offers, 'all'])?.isInvalidated).toBe(true);
    expect(qc.getQueryState([...queryKeys.offers, 'live'])?.isInvalidated).toBe(true);
    expect(qc.getQueryState(queryKeys.purchases)?.isInvalidated).toBe(false);
  });

  it('re-opens the stream when the session changes (login, logout)', async () => {
    const qc = setup(null);
    await waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));
    const anonymous = FakeEventSource.latest();

    act(() => qc.setQueryData(queryKeys.me, ALICE));
    await waitFor(() => expect(FakeEventSource.instances).toHaveLength(2));
    expect(anonymous.readyState).toBe(FakeEventSource.CLOSED);

    act(() => qc.setQueryData(queryKeys.me, null));
    await waitFor(() => expect(FakeEventSource.instances).toHaveLength(3));
  });
});
