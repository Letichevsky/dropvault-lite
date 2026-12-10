/**
 * Required test (brief, section 3): "No oversell".
 * 200 parallel reserve attempts from different players on an offer with 20 units give
 * exactly 20 successful reservations. The test creates its own players.
 *
 * Runs against a real PostgreSQL with a 50-connection pool, so up to 50 transactions
 * genuinely contend for the same offer row at the same time.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeClock } from '../../src/clock.js';
import { createPool, DEFAULT_POOL_OPTIONS, type Db } from '../../src/db/pool.js';
import { ReservationError } from '../../src/reservations/errors.js';
import { reserve } from '../../src/reservations/service.js';
import { createTestDb, testDatabaseUrl } from '../helpers/db.js';
import { createGame, createOffer, createPlayers, offerCounters } from '../helpers/fixtures.js';

const T0 = new Date('2026-12-10T12:00:00.000Z');
const ATTEMPTS = 200;
const STOCK = 20;

describe('required: no oversell under 200 parallel reservations', () => {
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

  const deps = () => ({ db, clock, reservationTtlMinutes: 5 });

  it('200 players x 1 unit on 20 units: exactly 20 succeed, 180 are sold out', async () => {
    const offerId = await createOffer(setupDb, { stock: STOCK, opensAt: T0, now: T0 });
    const players = await createPlayers(setupDb, ATTEMPTS, T0, 'one-unit');

    const results = await Promise.allSettled(players.map((playerId) => reserve(deps(), { offerId, playerId, quantity: 1 })));

    const succeeded = results.filter((r) => r.status === 'fulfilled');
    const failed = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(succeeded).toHaveLength(STOCK);
    expect(failed).toHaveLength(ATTEMPTS - STOCK);
    // Every failure is the expected business outcome, not a deadlock, timeout or crash.
    for (const f of failed) {
      expect(f.reason).toBeInstanceOf(ReservationError);
      expect((f.reason as ReservationError).code).toBe('SOLD_OUT');
    }

    // The database agrees with the API results.
    expect(await offerCounters(setupDb, offerId)).toEqual({ stock: STOCK, reserved: STOCK, sold: 0 });
    const { rows } = await setupDb.query<{ count: number; players: number; units: number }>(
      `SELECT count(*)::int AS count, count(DISTINCT player_id)::int AS players, sum(quantity)::int AS units
         FROM reservations WHERE offer_id = $1 AND status = 'active'`,
      [offerId],
    );
    expect(rows[0]).toEqual({ count: STOCK, players: STOCK, units: STOCK });
  });

  it('200 players x 1-3 units on 20 units: reserved units never exceed stock and match successes', async () => {
    const offerId = await createOffer(setupDb, { stock: STOCK, opensAt: T0, now: T0 });
    const players = await createPlayers(setupDb, ATTEMPTS, T0, 'multi-unit');
    const quantities = players.map((_, i) => (i % 3) + 1);

    const results = await Promise.allSettled(
      players.map((playerId, i) => reserve(deps(), { offerId, playerId, quantity: quantities[i]! })),
    );

    let reservedUnits = 0;
    let smallestFailedQuantity = Infinity;
    results.forEach((r, i) => {
      if (r.status === 'fulfilled') reservedUnits += r.value.quantity;
      else {
        expect((r.reason as ReservationError).code).toBe('SOLD_OUT');
        smallestFailedQuantity = Math.min(smallestFailedQuantity, quantities[i]!);
      }
    });

    const counters = await offerCounters(setupDb, offerId);
    expect(counters.reserved).toBe(reservedUnits);
    expect(counters.sold + counters.reserved).toBeLessThanOrEqual(STOCK);
    // Free units only go down during this test, so every refused request asked for more
    // than what is left at the end: nothing was refused while it still fit.
    expect(STOCK - counters.reserved).toBeLessThan(smallestFailedQuantity);
  });
});
