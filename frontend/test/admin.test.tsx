import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AdminPage } from '../src/admin/AdminPage';
import { toCents, validateDrop, type DropFormValues } from '../src/admin/dropForm';
import { RequireAuth } from '../src/auth/RequireAuth';
import { resetServerClock } from '../src/lib/serverClock';
import { ALICE, GAME, mockFetch, mockIntersectionObserver, renderApp } from './storeHarness';

const ADMIN = { ...ALICE, id: '1b1c2a54-3b1e-4c8a-9d2f-0a1b2c3d4e5f', username: 'admin', displayName: 'Admin', role: 'admin' as const };
const IMG = '/images/offers/street-kings/bmw-m3-e46.jpg';
const CREATED_ID = '7f1c2a54-3b1e-4c8a-9d2f-000000000001';

const order = (i: number, status: 'confirmed' | 'refund_required') => ({
  id: `8f1c2a54-3b1e-4c8a-9d2f-${String(i).padStart(12, '0')}`,
  playerUsername: i % 2 ? 'alice' : 'bob',
  playerName: i % 2 ? 'Alice' : 'Bob',
  offerName: `Car ${i}`,
  gameName: 'Street Kings',
  quantity: 2,
  amountCents: 2998,
  status,
  createdAt: '2026-12-10T11:00:00.000Z',
});

const values = (patch: Partial<DropFormValues> = {}): DropFormValues => ({
  gameId: GAME.id,
  name: 'BMW M3 E46',
  category: 'skin',
  price: '49.99',
  stock: '3',
  opensAt: '2026-12-10T18:30',
  imageUrl: IMG,
  coins: '',
  ...patch,
});

describe('create-drop rules (same as the API and the schema)', () => {
  it('turns typed text into the API payload', () => {
    const r = validateDrop(values({ price: '0.29' }));
    expect(r).toEqual({
      ok: true,
      payload: {
        gameId: GAME.id,
        name: 'BMW M3 E46',
        category: 'skin',
        priceCents: 29,
        stock: 3,
        opensAt: new Date('2026-12-10T18:30').toISOString(),
        imageUrl: IMG,
        coins: null,
      },
    });
    expect([toCents('49.99'), toCents('5'), toCents('0.5'), toCents('1.10')]).toEqual([4999, 500, 50, 110]);
  });

  it('coin pack: coins required, image dropped; bundle: bonus coins optional; car: never coins', () => {
    expect(validateDrop(values({ category: 'currency_pack', coins: '' }))).toMatchObject({ ok: false, errors: { coins: expect.any(String) } });
    expect(validateDrop(values({ category: 'currency_pack', coins: '1200' }))).toMatchObject({
      ok: true,
      payload: { imageUrl: null, coins: 1200 },
    });
    expect(validateDrop(values({ category: 'bundle', coins: '' }))).toMatchObject({ ok: true, payload: { coins: null } });
    expect(validateDrop(values({ category: 'bundle', coins: '500' }))).toMatchObject({ ok: true, payload: { coins: 500 } });
    expect(validateDrop(values({ category: 'bundle', imageUrl: '' }))).toMatchObject({ ok: false, errors: { imageUrl: 'Pick an image.' } });
    expect(validateDrop(values({ category: 'skin', coins: '500' }))).toMatchObject({ ok: true, payload: { coins: null } });
  });

  it('rejects bad numbers with a message per field', () => {
    const r = validateDrop(values({ name: ' ', price: '0', stock: '1.5', opensAt: '', coins: '' }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(Object.keys(r.errors).sort()).toEqual(['name', 'opensAt', 'price', 'stock']);
    expect(validateDrop(values({ price: '49.999' })).ok).toBe(false);
    expect(validateDrop(values({ category: 'currency_pack', coins: '-5' })).ok).toBe(false);
  });
});

describe('admin page', () => {
  beforeEach(() => {
    resetServerClock(() => new Date('2026-12-10T12:00:00.000Z').getTime());
    mockIntersectionObserver();
  });
  afterEach(() => vi.unstubAllGlobals());

  const routes = [{ path: '/admin', element: <RequireAuth admin><AdminPage /></RequireAuth> }];

  function api(opts: { createStatus?: number; createBody?: unknown } = {}) {
    return mockFetch((url, init) => {
      if (url.pathname === '/api/admin/images') {
        return { status: 200, body: { games: [{ gameId: GAME.id, images: [{ url: IMG, path: IMG, usedBy: 'BMW M3 E46' }] }] } };
      }
      if (url.pathname === '/api/admin/orders') {
        const refundsOnly = url.searchParams.get('status') === 'refund_required';
        const orders = refundsOnly ? [order(2, 'refund_required')] : [order(1, 'confirmed'), order(2, 'refund_required')];
        return { status: 200, body: { orders, nextCursor: null } };
      }
      if (url.pathname === '/api/admin/offers' && init?.method === 'POST') {
        return { status: opts.createStatus ?? 201, body: opts.createBody ?? { offer: { id: CREATED_ID, name: 'BMW M3 E46' } } };
      }
      return undefined;
    });
  }

  it('a logged-in player sees "no access" and no admin request is made', () => {
    const calls = api();
    renderApp(routes, { at: '/admin', me: ALICE });
    expect(screen.getByRole('heading', { name: 'No access' })).toBeInTheDocument();
    expect(calls).toHaveLength(0);
  });

  it('lists all orders and marks refund_required clearly; the filter narrows to them', async () => {
    const calls = api();
    renderApp(routes, { at: '/admin', me: ADMIN });
    const table = await screen.findByRole('table');
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent(/Alice \(alice\).*Car 1.*2.*\$29\.98.*Confirmed/);
    expect(rows[1]).toHaveTextContent(/Bob \(bob\).*Car 2.*Refund required/);
    expect(rows[1]).toHaveAttribute('data-status', 'refund_required');
    expect(rows[1]!.className).toContain('bg-warn-400/10');
    expect(rows[0]!.className).not.toContain('bg-warn');

    fireEvent.click(screen.getByLabelText('Only refund required'));
    await waitFor(() => expect(within(screen.getByRole('table')).getAllByRole('row')).toHaveLength(2));
    expect(calls.some((c) => c.url.searchParams.get('status') === 'refund_required')).toBe(true);
  });

  it('creates a drop: only that game’s images, the payload the API expects, then a fresh form', async () => {
    const calls = api();
    renderApp(routes, { at: '/admin', me: ADMIN });
    expect(screen.getByText('Choose a game to see its images.')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Game'), { target: { value: GAME.id } });
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'BMW M3 E46' } });
    fireEvent.change(screen.getByLabelText('Price (USD)'), { target: { value: '49.99' } });
    fireEvent.change(screen.getByLabelText('Stock (units)'), { target: { value: '3' } });
    fireEvent.change(screen.getByLabelText('Opens at (your time zone)'), { target: { value: '2026-12-10T18:30' } });
    fireEvent.click(await screen.findByRole('radio', { name: 'BMW M3 E46' }));
    // A car has no coins field.
    expect(screen.queryByLabelText(/coins/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Create drop' }));
    expect(await screen.findByText(/is live in the store/)).toBeInTheDocument();
    const post = calls.find((c) => c.init?.method === 'POST')!;
    expect(JSON.parse(post.init!.body as string)).toEqual({
      gameId: GAME.id,
      name: 'BMW M3 E46',
      category: 'skin',
      priceCents: 4999,
      stock: 3,
      opensAt: new Date('2026-12-10T18:30').toISOString(),
      imageUrl: IMG,
      coins: null,
    });
    expect(screen.getByLabelText('Name')).toHaveValue('');
  });

  it('shows the field errors locally without sending, and the server’s field errors next to the field', async () => {
    const calls = api({
      createStatus: 400,
      createBody: { error: 'INVALID_DROP', issues: [{ field: 'imageUrl', message: 'Pick one of this game’s images.' }] },
    });
    renderApp(routes, { at: '/admin', me: ADMIN });
    fireEvent.click(screen.getByRole('button', { name: 'Create drop' }));
    expect(screen.getByText('Choose a game.')).toBeInTheDocument();
    expect(screen.getByLabelText('Name')).toHaveAttribute('aria-invalid', 'true');
    expect(calls.filter((c) => c.init?.method === 'POST')).toHaveLength(0);

    fireEvent.click(screen.getByRole('radio', { name: 'Coin pack' }));
    fireEvent.change(screen.getByLabelText('Game'), { target: { value: GAME.id } });
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Coins' } });
    fireEvent.change(screen.getByLabelText('Price (USD)'), { target: { value: '4.99' } });
    fireEvent.change(screen.getByLabelText('Stock (units)'), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText('Coins in the pack'), { target: { value: '1200' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Create drop' })));
    // A coin pack shows no image picker, but a server issue on another field is still shown.
    expect(await screen.findByText('Pick one of this game’s images.')).toBeInTheDocument();
  });
});
