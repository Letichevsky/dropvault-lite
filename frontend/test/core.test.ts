import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, apiRequest } from '../src/api/client';
import { offersPageSchema, parseLiveEvent } from '../src/api/schemas';
import { safeNextPath, validateLogin } from '../src/auth/loginForm';
import { resetServerClock, serverNow, syncServerClock } from '../src/lib/serverClock';
import { formatDuration } from '../src/lib/ticker';

const OFFER = {
  id: '6f1c2a54-3b1e-4c8a-9d2f-0a1b2c3d4e5f',
  gameId: 'street-kings',
  gameName: 'Street Kings',
  name: 'BMW M3 E46',
  category: 'skin',
  priceCents: 1499,
  imageUrl: '/images/offers/street-kings/bmw-m3-e46.jpg',
  opensAt: '2026-12-10T12:00:00.000Z',
  stock: 25,
  available: 24,
  status: 'live',
  coins: null,
};

describe('response contracts', () => {
  it('parses an offer page and turns timestamps into dates', () => {
    const page = offersPageSchema.parse({ offers: [OFFER], nextCursor: null, serverTime: '2026-12-10T12:00:01.000Z' });
    expect(page.offers[0]!.opensAt).toBeInstanceOf(Date);
  });

  it('rejects unsafe image URLs and wrong types', () => {
    const bad = (patch: object) =>
      offersPageSchema.safeParse({ offers: [{ ...OFFER, ...patch }], nextCursor: null, serverTime: OFFER.opensAt }).success;
    expect(bad({ imageUrl: 'javascript:alert(1)' })).toBe(false);
    expect(bad({ imageUrl: '/etc/passwd' })).toBe(false);
    expect(bad({ available: -1 })).toBe(false);
    expect(bad({ status: 'free' })).toBe(false);
    expect(bad({ imageUrl: 'https://cdn.example.com/images/a.jpg' })).toBe(true);
    expect(bad({ extraFieldFromANewerBackend: 1 })).toBe(true);
  });

  it('parses known live events and drops unknown or malformed ones', () => {
    expect(parseLiveEvent('stock', JSON.stringify({ offerId: OFFER.id, available: 3, serverTime: OFFER.opensAt }))).toMatchObject({
      type: 'stock',
      data: { available: 3 },
    });
    expect(parseLiveEvent('stock', '{"offerId":"x","available":3}')).toBeNull();
    expect(parseLiveEvent('stock', 'not json')).toBeNull();
    expect(parseLiveEvent('surprise', '{}')).toBeNull();
  });
});

describe('API client', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    resetServerClock();
  });

  const respond = (status: number, body: unknown, headers: Record<string, string> = {}) =>
    vi.stubGlobal('fetch', vi.fn(async () => new Response(body === undefined ? null : JSON.stringify(body), { status, headers })));

  it('turns error bodies into ApiError with the server code and details', async () => {
    respond(409, { error: 'ALREADY_RESERVED', reservationId: OFFER.id });
    await expect(apiRequest('/x', offersPageSchema)).rejects.toMatchObject({
      status: 409,
      code: 'ALREADY_RESERVED',
      details: { reservationId: OFFER.id },
    });
  });

  it('reads Retry-After on 429', async () => {
    respond(429, { error: 'TOO_MANY_ATTEMPTS' }, { 'retry-after': '120' });
    await expect(apiRequest('/x', offersPageSchema)).rejects.toMatchObject({ code: 'TOO_MANY_ATTEMPTS', details: { retryAfterSeconds: 120 } });
  });

  it('reports a response that breaks its contract instead of rendering it', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    respond(200, { offers: 'nope' });
    await expect(apiRequest('/x', offersPageSchema)).rejects.toMatchObject({ code: 'BAD_RESPONSE' });
  });

  it('maps a network failure to NETWORK', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))));
    const err = await apiRequest('/x', offersPageSchema).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).code).toBe('NETWORK');
  });

  it('syncs the server clock from serverTime', async () => {
    resetServerClock(() => 1_000_000);
    respond(200, { offers: [], nextCursor: null, serverTime: new Date(1_060_000).toISOString() });
    await apiRequest('/x', offersPageSchema);
    expect(serverNow()).toBe(1_060_000);
  });
});

describe('server clock', () => {
  let local = 0;
  beforeEach(() => resetServerClock(() => local));

  it('corrects for half the round trip', () => {
    local = 10_000;
    syncServerClock(new Date(20_000), 9_000, 11_000); // server stamped at the middle
    expect(serverNow()).toBe(20_000);
  });

  it('keeps the most precise sample (smallest round trip) until it gets old', () => {
    local = 10_000;
    syncServerClock(new Date(20_000), 9_900, 10_100); // rtt 200 -> offset +10_000
    syncServerClock(new Date(99_000), 5_000, 15_000); // rtt 10_000: less precise, ignored
    expect(serverNow()).toBe(20_000);
    local = 80_000; // a minute later the kept sample is stale, a new one wins
    syncServerClock(new Date(95_000), 75_000, 85_000);
    expect(serverNow()).toBe(95_000);
  });
});

describe('login form', () => {
  it('explains what is missing', () => {
    expect(validateLogin({ username: '  ', password: '' })).toEqual({
      ok: false,
      errors: { username: 'Enter your player name.', password: 'Enter your password.' },
    });
    expect(validateLogin({ username: ' alice ', password: 'x' })).toEqual({ ok: true, data: { username: 'alice', password: 'x' } });
  });

  it('only redirects to paths on this site after login', () => {
    expect(safeNextPath('/purchases?x=1')).toBe('/purchases?x=1');
    for (const bad of [null, 'https://evil.example', '//evil.example', '/\\evil.example', 'javascript:alert(1)']) {
      expect(safeNextPath(bad)).toBe('/');
    }
  });
});

describe('duration format', () => {
  it('formats countdowns', () => {
    expect(formatDuration(65)).toBe('1:05');
    expect(formatDuration(3723)).toBe('1:02:03');
    expect(formatDuration(2 * 86_400 + 3 * 3600)).toBe('2d 3h');
    expect(formatDuration(-5)).toBe('0:00');
  });
});
