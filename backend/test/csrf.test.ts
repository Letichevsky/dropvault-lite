import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../src/clock.js';
import type { Db } from '../src/db/pool.js';
import { APP_ORIGIN, buildTestApp } from './helpers/app.js';
import { createTestDb } from './helpers/db.js';
import { createPlayers, createSessions } from './helpers/fixtures.js';

const T0 = new Date('2026-12-10T12:00:00.000Z');

describe('CSRF guard', () => {
  const clock = new FakeClock(T0);
  let db: Db;
  let app: FastifyInstance;
  let player: string;
  let token: string;

  beforeAll(async () => {
    db = await createTestDb(clock);
    [player] = (await createPlayers(db, 1, T0)) as [string];
    app = buildTestApp(db, clock).app;
  });

  // A fresh session per test: a forged request that got through in one test must not
  // break the next one.
  beforeEach(async () => {
    [token] = (await createSessions(db, [player], T0)) as [string];
  });

  afterAll(async () => {
    await db.end();
  });

  const post = (url: string, headers: Record<string, string>) =>
    app.inject({ method: 'POST', url, headers, cookies: { dv_session: token }, payload: {} });

  it('rejects a cross-site POST (Sec-Fetch-Site) even with a valid session cookie', async () => {
    for (const site of ['cross-site', 'same-site']) {
      const res = await post('/api/auth/logout', { 'sec-fetch-site': site });
      expect(res.statusCode).toBe(403);
      expect(res.json()).toEqual({ error: 'CROSS_SITE_REQUEST_REJECTED' });
    }
    // The session survived the forged requests.
    expect((await app.inject({ method: 'GET', url: '/api/auth/me', cookies: { dv_session: token } })).statusCode).toBe(200);
  });

  it('rejects a POST from a foreign Origin', async () => {
    expect((await post('/api/auth/login', { origin: 'https://evil.example' })).statusCode).toBe(403);
    expect((await post('/api/offers/00000000-0000-4000-8000-000000000000/reservations', { origin: 'http://localhost:9999' })).statusCode).toBe(403);
  });

  it('allows same-origin browser requests and non-browser clients', async () => {
    // Pass the guard; then fail later for their own reasons (wrong credentials).
    expect((await post('/api/auth/login', { 'sec-fetch-site': 'same-origin', origin: APP_ORIGIN })).statusCode).toBe(401);
    expect((await post('/api/auth/login', {})).statusCode).toBe(401);
  });

  it('does not check reads', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { 'sec-fetch-site': 'cross-site', origin: 'https://evil.example' },
      cookies: { dv_session: token },
    });
    expect(res.statusCode).toBe(200);
  });

  it('does not apply to the server-to-server payment webhook', async () => {
    const res = await post('/api/webhooks/payments', { origin: 'https://provider.example' });
    // Not blocked as cross-site: it reached the webhook's own (signature) check.
    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual({ error: 'INVALID_SIGNATURE' });
  });
});
