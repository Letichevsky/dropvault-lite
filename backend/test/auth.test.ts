import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../src/clock.js';
import type { Db } from '../src/db/pool.js';
import { buildTestApp } from './helpers/app.js';
import { createTestDb } from './helpers/db.js';
import { createPlayerWithPassword } from './helpers/fixtures.js';

const T0 = new Date('2026-12-10T12:00:00.000Z');
const INVALID = { error: 'INVALID_CREDENTIALS', message: 'Invalid username or password' };

describe('login, sessions and brute-force protection', () => {
  let clock: FakeClock;
  let db: Db;
  let app: FastifyInstance;

  beforeAll(async () => {
    db = await createTestDb(new FakeClock(T0));
    await createPlayerWithPassword(db, 'alice', 'alice-pass', T0);
    await createPlayerWithPassword(db, 'bob', 'bob-pass', T0);
  });

  beforeEach(async () => {
    clock = new FakeClock(T0);
    app = buildTestApp(db, clock, { LOGIN_MAX_FAILURES_PER_USERNAME: '5', LOGIN_MAX_FAILURES_PER_IP: '20' }).app;
    await db.query('TRUNCATE sessions, login_throttle');
  });

  afterAll(async () => {
    await db.end();
  });

  const login = (username: unknown, password: unknown, ip = '10.0.0.1') =>
    app.inject({ method: 'POST', url: '/api/auth/login', payload: { username, password }, remoteAddress: ip });
  const tokenFrom = (res: { cookies: Array<{ name: string; value: string }> }) =>
    res.cookies.find((c) => c.name === 'dv_session')!.value;
  const me = (token: string) => app.inject({ method: 'GET', url: '/api/auth/me', cookies: { dv_session: token } });

  it('logs in, sets a hardened session cookie, and the session identifies the player', async () => {
    const res = await login('alice', 'alice-pass');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ player: { username: 'alice', displayName: 'alice' } });

    const cookie = res.cookies.find((c) => c.name === 'dv_session')!;
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'Lax', path: '/', maxAge: 12 * 3600 });
    expect(cookie.value.length).toBeGreaterThanOrEqual(43); // 256 random bits

    expect((await me(cookie.value)).json()).toMatchObject({ player: { username: 'alice' } });
  });

  it('stores only a hash of the session token', async () => {
    const token = tokenFrom(await login('alice', 'alice-pass'));
    const { rows } = await db.query<{ token_hash: string }>('SELECT token_hash FROM sessions');
    expect(rows).toHaveLength(1);
    expect(rows[0]!.token_hash).not.toContain(token);
    expect(rows[0]!.token_hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('usernames are case-insensitive', async () => {
    expect((await login('  ALICE ', 'alice-pass')).statusCode).toBe(200);
  });

  it('gives the exact same answer for a wrong password, an unknown user and a malformed body', async () => {
    const answers = [
      await login('alice', 'wrong'),
      await login('nobody', 'alice-pass'),
      await login('', ''),
      await login(42, null),
    ];
    for (const a of answers) {
      expect(a.statusCode).toBe(401);
      expect(a.json()).toEqual(INVALID);
      expect(a.cookies).toHaveLength(0);
    }
  });

  it('logout revokes the session immediately', async () => {
    const token = tokenFrom(await login('alice', 'alice-pass'));
    const out = await app.inject({ method: 'POST', url: '/api/auth/logout', cookies: { dv_session: token } });
    expect(out.statusCode).toBe(204);
    expect((await me(token)).statusCode).toBe(401);
  });

  it('a session stops working when it expires', async () => {
    const token = tokenFrom(await login('alice', 'alice-pass'));
    clock.advanceMinutes(12 * 60 - 1);
    expect((await me(token)).statusCode).toBe(200);
    clock.advanceMinutes(1);
    expect((await me(token)).statusCode).toBe(401);
  });

  it('rejects requests without a valid session', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/auth/me' })).statusCode).toBe(401);
    expect((await me('forged-token')).statusCode).toBe(401);
  });

  describe('per-username limit', () => {
    it('blocks a username after 5 failures, even with the right password, until the window ends', async () => {
      for (let i = 0; i < 5; i++) expect((await login('alice', 'wrong', `10.0.1.${i}`)).statusCode).toBe(401);

      const blocked = await login('alice', 'alice-pass', '10.0.2.1'); // other IP, right password
      expect(blocked.statusCode).toBe(429);
      expect(blocked.json()).toEqual({ error: 'TOO_MANY_ATTEMPTS', message: 'Too many login attempts. Try again later.' });
      expect(Number(blocked.headers['retry-after'])).toBe(15 * 60);

      // Other usernames are not affected.
      expect((await login('bob', 'bob-pass', '10.0.2.1')).statusCode).toBe(200);

      clock.advanceMinutes(15);
      expect((await login('alice', 'alice-pass', '10.0.2.1')).statusCode).toBe(200);
    });

    it('applies to unknown usernames too, so throttling does not reveal which names exist', async () => {
      for (let i = 0; i < 5; i++) await login('ghost', 'x', `10.0.3.${i}`);
      expect((await login('ghost', 'x', '10.0.4.1')).statusCode).toBe(429);
    });

    it('a successful login resets the username counter', async () => {
      for (let i = 0; i < 4; i++) await login('alice', 'wrong');
      expect((await login('alice', 'alice-pass')).statusCode).toBe(200);
      for (let i = 0; i < 5; i++) expect((await login('alice', 'wrong')).statusCode).toBe(401);
      expect((await login('alice', 'wrong')).statusCode).toBe(429);
    });

    it('is race-free: 12 parallel wrong attempts give exactly 5 checked and 7 blocked', async () => {
      const results = await Promise.all(Array.from({ length: 12 }, (_, i) => login('alice', 'wrong', `10.0.5.${i}`)));
      const codes = results.map((r) => r.statusCode);
      expect(codes.filter((c) => c === 401)).toHaveLength(5);
      expect(codes.filter((c) => c === 429)).toHaveLength(7);
    });
  });

  describe('per-IP limit', () => {
    it('blocks an IP after 20 failures across any usernames', async () => {
      for (let i = 0; i < 20; i++) expect((await login(`user${i}`, 'x', '10.9.9.9')).statusCode).toBe(401);
      expect((await login('alice', 'alice-pass', '10.9.9.9')).statusCode).toBe(429);
      // Another IP is unaffected.
      expect((await login('alice', 'alice-pass', '10.9.9.10')).statusCode).toBe(200);
    });

    it('successful logins do not use up the IP budget', async () => {
      for (let i = 0; i < 30; i++) expect((await login('bob', 'bob-pass', '10.8.8.8')).statusCode).toBe(200);
    });
  });
});

describe('client IP behind the trusted proxy (TRUST_PROXY=uniquelocal)', () => {
  let db: Db;

  beforeAll(async () => {
    db = await createTestDb(new FakeClock(T0));
    await createPlayerWithPassword(db, 'alice', 'alice-pass', T0);
  });

  afterAll(async () => {
    await db.end();
  });

  it('uses the address the proxy reports, so different clients get separate IP limits', async () => {
    const { app } = buildTestApp(db, new FakeClock(T0), { TRUST_PROXY: 'uniquelocal', LOGIN_MAX_FAILURES_PER_IP: '2' });
    const login = (clientIp: string, username: string) =>
      app.inject({
        method: 'POST',
        url: '/api/auth/login',
        remoteAddress: '172.20.0.5', // the proxy
        headers: { 'x-forwarded-for': clientIp },
        payload: { username, password: 'wrong' },
      });
    expect((await login('203.0.113.1', 'u1')).statusCode).toBe(401);
    expect((await login('203.0.113.1', 'u2')).statusCode).toBe(401);
    expect((await login('203.0.113.1', 'u3')).statusCode).toBe(429); // that client is limited
    expect((await login('203.0.113.2', 'u4')).statusCode).toBe(401); // another one is not
  });

  it('without a trusted proxy, a forged X-Forwarded-For is ignored', async () => {
    const { app } = buildTestApp(db, new FakeClock(T0), { LOGIN_MAX_FAILURES_PER_IP: '2' });
    const login = (forged: string, username: string) =>
      app.inject({
        method: 'POST',
        url: '/api/auth/login',
        remoteAddress: '198.51.100.7',
        headers: { 'x-forwarded-for': forged },
        payload: { username, password: 'wrong' },
      });
    expect((await login('1.1.1.1', 'v1')).statusCode).toBe(401);
    expect((await login('2.2.2.2', 'v2')).statusCode).toBe(401);
    expect((await login('3.3.3.3', 'v3')).statusCode).toBe(429); // rotating the header does not help
  });
});
