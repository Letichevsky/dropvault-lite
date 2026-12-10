/**
 * Required test (brief, section 3), HTTP version: 200 parallel reserve requests from 200
 * different logged-in players on an offer with 20 units give exactly 20 successes.
 * Same as no-oversell.test.ts, but through the real route: session cookie, validation,
 * error mapping and the service, with a 50-connection pool.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeClock } from '../../src/clock.js';
import { createPool, DEFAULT_POOL_OPTIONS, type Db } from '../../src/db/pool.js';
import { buildTestApp } from '../helpers/app.js';
import { createTestDb, testDatabaseUrl } from '../helpers/db.js';
import { createGame, createOffer, createPlayers, createSessions, offerCounters } from '../helpers/fixtures.js';

const T0 = new Date('2026-12-10T12:00:00.000Z');

describe('required (HTTP): no oversell under 200 parallel reserve requests', () => {
  const clock = new FakeClock(T0);
  let setupDb: Db;
  let db: Db;

  beforeAll(async () => {
    setupDb = await createTestDb(clock);
    await createGame(setupDb);
    db = createPool(testDatabaseUrl(), { ...DEFAULT_POOL_OPTIONS, max: 50, connectionTimeoutMs: 30_000 });
  });

  afterAll(async () => {
    await db.end();
    await setupDb.end();
  });

  it('200 logged-in players, 1 unit each, 20 units: exactly 20 x 201 and 180 x 409 SOLD_OUT', async () => {
    const { app } = buildTestApp(db, clock);
    const offerId = await createOffer(setupDb, { stock: 20, opensAt: T0, now: T0 });
    const players = await createPlayers(setupDb, 200, T0, 'http');
    const tokens = await createSessions(setupDb, players, T0);

    const responses = await Promise.all(
      tokens.map((token) =>
        app.inject({
          method: 'POST',
          url: `/api/offers/${offerId}/reservations`,
          cookies: { dv_session: token },
          payload: { quantity: 1 },
        }),
      ),
    );

    const created = responses.filter((r) => r.statusCode === 201);
    const soldOut = responses.filter((r) => r.statusCode === 409 && r.json().error === 'SOLD_OUT');
    expect(created).toHaveLength(20);
    expect(soldOut).toHaveLength(180);

    expect(await offerCounters(setupDb, offerId)).toEqual({ stock: 20, reserved: 20, sold: 0 });
    const { rows } = await setupDb.query<{ n: number; players: number }>(
      `SELECT count(*)::int AS n, count(DISTINCT player_id)::int AS players
         FROM reservations WHERE offer_id = $1 AND status = 'active'`,
      [offerId],
    );
    expect(rows[0]).toEqual({ n: 20, players: 20 });
    await app.close();
  });
});
