/**
 * Required test (brief, section 3): "Expiry", first half.
 * With a controlled clock and no real waiting, an unpaid reservation expires and its
 * units return to stock. Covered for both release paths: lazy (on the next reserve)
 * and the background sweeper.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../src/clock.js';
import type { Db } from '../../src/db/pool.js';
import { ReservationError } from '../../src/reservations/errors.js';
import { reserve, sweepExpired } from '../../src/reservations/service.js';
import { createTestDb } from '../helpers/db.js';
import { createGame, createOffer, createPlayers, offerCounters } from '../helpers/fixtures.js';

const T0 = new Date('2026-12-10T12:00:00.000Z');
const TTL_MINUTES = 5;

describe('required: an unpaid reservation expires and its units return', () => {
  let clock: FakeClock;
  let db: Db;
  let alice: string;
  let bob: string;

  beforeAll(async () => {
    db = await createTestDb(new FakeClock(T0));
    await createGame(db);
    [alice, bob] = (await createPlayers(db, 2, T0)) as [string, string];
  });

  beforeEach(async () => {
    clock = new FakeClock(T0);
    // Each test starts with no offers or reservations, so sweeper totals are exact and a
    // failing test cannot leak state into the next one.
    await db.query('TRUNCATE reservations, offers CASCADE');
  });

  afterAll(async () => {
    await db.end();
  });

  const deps = () => ({ db, clock, reservationTtlMinutes: TTL_MINUTES });

  async function reservationStatus(id: string) {
    const { rows } = await db.query<{ status: string; closed_at: Date | null }>(
      'SELECT status, closed_at FROM reservations WHERE id = $1',
      [id],
    );
    return rows[0]!;
  }

  it('holds units for exactly the window, then returns them on the next reserve (lazy)', async () => {
    const offerId = await createOffer(db, { stock: 5, opensAt: T0, now: T0 });

    const held = await reserve(deps(), { offerId, playerId: alice, quantity: 3 });
    expect(held.expiresAt.toISOString()).toBe('2026-12-10T12:05:00.000Z');
    expect(await offerCounters(db, offerId)).toMatchObject({ reserved: 3, sold: 0 });

    // One second before the window ends the units are still held: only 2 are free.
    clock.advanceMs(TTL_MINUTES * 60_000 - 1_000);
    await expect(reserve(deps(), { offerId, playerId: bob, quantity: 3 })).rejects.toMatchObject({ code: 'SOLD_OUT' });
    expect((await reservationStatus(held.id)).status).toBe('active');

    // At expires_at the reservation is over (the window is [created_at, expires_at)).
    clock.advanceMs(1_000);
    const bobs = await reserve(deps(), { offerId, playerId: bob, quantity: 3 });

    expect(bobs.quantity).toBe(3);
    expect(await reservationStatus(held.id)).toEqual({ status: 'expired', closed_at: clock.now() });
    // Alice's 3 units went back to stock and Bob took 3: still exactly 3 reserved.
    expect(await offerCounters(db, offerId)).toEqual({ stock: 5, reserved: 3, sold: 0 });
  });

  it('returns units via the sweeper when nobody touches the offer, exactly once', async () => {
    const offerId = await createOffer(db, { stock: 10, opensAt: T0, now: T0 });
    const held = await reserve(deps(), { offerId, playerId: alice, quantity: 2 });

    clock.advanceMinutes(TTL_MINUTES - 1);
    expect(await sweepExpired(deps())).toBe(0);
    expect(await offerCounters(db, offerId)).toMatchObject({ reserved: 2 });

    clock.advanceMinutes(1);
    expect(await sweepExpired(deps())).toBe(2);
    expect(await offerCounters(db, offerId)).toEqual({ stock: 10, reserved: 0, sold: 0 });
    expect(await reservationStatus(held.id)).toEqual({ status: 'expired', closed_at: clock.now() });

    // A second pass finds nothing: units are never returned twice.
    clock.advanceMinutes(1);
    expect(await sweepExpired(deps())).toBe(0);
    expect(await offerCounters(db, offerId)).toMatchObject({ reserved: 0 });
  });

  it('lets the same player reserve again after the window, but not extend it before', async () => {
    const offerId = await createOffer(db, { stock: 10, opensAt: T0, now: T0 });
    await reserve(deps(), { offerId, playerId: alice, quantity: 1 });

    clock.advanceMinutes(2);
    await expect(reserve(deps(), { offerId, playerId: alice, quantity: 1 })).rejects.toMatchObject({
      code: 'ALREADY_RESERVED',
    });

    clock.advanceMinutes(3);
    const again = await reserve(deps(), { offerId, playerId: alice, quantity: 1 });
    expect(again.expiresAt.toISOString()).toBe('2026-12-10T12:10:00.000Z');
    expect(await offerCounters(db, offerId)).toMatchObject({ reserved: 1 });
  });

  it('is a ReservationError, not a crash', async () => {
    const offerId = await createOffer(db, { stock: 1, opensAt: T0, now: T0 });
    await reserve(deps(), { offerId, playerId: alice, quantity: 1 });
    await expect(reserve(deps(), { offerId, playerId: bob, quantity: 1 })).rejects.toBeInstanceOf(ReservationError);
  });
});
