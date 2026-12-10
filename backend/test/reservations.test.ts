import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { FakeClock } from '../src/clock.js';
import type { Db } from '../src/db/pool.js';
import { withTransaction } from '../src/db/tx.js';
import { reserve, sweepExpired } from '../src/reservations/service.js';
import { createTestDb } from './helpers/db.js';
import { createGame, createOffer, createPlayers, offerCounters } from './helpers/fixtures.js';

const T0 = new Date('2026-12-10T12:00:00.000Z');

describe('reserve rules', () => {
  const clock = new FakeClock(T0);
  let db: Db;
  let players: string[];

  beforeAll(async () => {
    db = await createTestDb(clock);
    await createGame(db);
    players = await createPlayers(db, 20, T0);
  });

  afterAll(async () => {
    await db.end();
  });

  const deps = (c = clock) => ({ db, clock: c, reservationTtlMinutes: 5 });
  const p = (i: number) => players[i]!;

  it('refuses a drop before it opens and accepts it exactly at opening time', async () => {
    const opensAt = new Date(T0.getTime() + 60_000);
    const offerId = await createOffer(db, { stock: 5, opensAt, now: T0 });
    const c = new FakeClock(T0);

    await expect(reserve(deps(c), { offerId, playerId: p(0), quantity: 1 })).rejects.toMatchObject({ code: 'NOT_OPEN' });
    expect(await offerCounters(db, offerId)).toMatchObject({ reserved: 0 });

    c.advanceMs(60_000);
    await expect(reserve(deps(c), { offerId, playerId: p(0), quantity: 1 })).resolves.toMatchObject({ quantity: 1 });
  });

  it('accepts only whole quantities from 1 to 3', async () => {
    const offerId = await createOffer(db, { stock: 50, opensAt: T0, now: T0 });
    for (const quantity of [0, 4, -1, 1.5, Number.NaN]) {
      await expect(reserve(deps(), { offerId, playerId: p(1), quantity })).rejects.toMatchObject({
        code: 'INVALID_QUANTITY',
      });
    }
    await expect(reserve(deps(), { offerId, playerId: p(1), quantity: 3 })).resolves.toMatchObject({ quantity: 3 });
  });

  it('reports an unknown or malformed offer id as not found', async () => {
    await expect(reserve(deps(), { offerId: randomUUID(), playerId: p(2), quantity: 1 })).rejects.toMatchObject({
      code: 'OFFER_NOT_FOUND',
    });
    await expect(reserve(deps(), { offerId: 'not-a-uuid', playerId: p(2), quantity: 1 })).rejects.toMatchObject({
      code: 'OFFER_NOT_FOUND',
    });
  });

  it('is all-or-nothing: 3 units with 2 free reserves nothing', async () => {
    const offerId = await createOffer(db, { stock: 2, opensAt: T0, now: T0 });
    await expect(reserve(deps(), { offerId, playerId: p(3), quantity: 3 })).rejects.toMatchObject({ code: 'SOLD_OUT' });
    expect(await offerCounters(db, offerId)).toMatchObject({ reserved: 0 });
    await expect(reserve(deps(), { offerId, playerId: p(3), quantity: 2 })).resolves.toMatchObject({ quantity: 2 });
    expect(await offerCounters(db, offerId)).toMatchObject({ reserved: 2 });
  });

  it('a double click (10 parallel requests from one player) holds units only once', async () => {
    const offerId = await createOffer(db, { stock: 50, opensAt: T0, now: T0 });
    const results = await Promise.allSettled(
      Array.from({ length: 10 }, () => reserve(deps(), { offerId, playerId: p(4), quantity: 2 })),
    );
    const ok = results.filter((r) => r.status === 'fulfilled');
    const refused = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(ok).toHaveLength(1);
    const winner = (ok[0] as PromiseFulfilledResult<{ id: string }>).value.id;
    // Every refused request, also those that lost the race at the unique index, gets the id.
    for (const r of refused) expect(r.reason).toMatchObject({ code: 'ALREADY_RESERVED', reservationId: winner });
    expect(await offerCounters(db, offerId)).toMatchObject({ reserved: 2 });
  });

  it('a writer that skips the lock protocol still cannot create a second active reservation', async () => {
    // Another writer inserts an active reservation WITHOUT taking the offer lock and keeps it
    // uncommitted. Its foreign key check holds FOR KEY SHARE on the offer row, which conflicts
    // with reserve()'s FOR UPDATE: reserve() waits on the offer row, then sees the committed
    // reservation and answers ALREADY_RESERVED with its id. (This is also why the
    // unique-index catch in reserve() is unreachable while the lock is FOR UPDATE.)
    const offerId = await createOffer(db, { stock: 5, opensAt: T0, now: T0 });
    const other = await db.connect();
    try {
      await other.query('BEGIN');
      const { rows } = await other.query<{ id: string }>(
        `INSERT INTO reservations (offer_id, player_id, quantity, status, created_at, expires_at)
         VALUES ($1, $2, 1, 'active', $3, $4) RETURNING id`,
        [offerId, p(8), T0, new Date(T0.getTime() + 300_000)],
      );
      const attempt = reserve(deps(), { offerId, playerId: p(8), quantity: 1 });
      attempt.catch(() => undefined); // asserted below; avoid an unhandled rejection meanwhile

      // Commit only once reserve() is really waiting on the offer row lock (not a fixed sleep).
      let waiting = false;
      for (let i = 0; i < 100 && !waiting; i++) {
        const { rows: w } = await db.query(
          `SELECT 1 FROM pg_stat_activity
            WHERE datname = current_database() AND wait_event_type = 'Lock'
              AND query LIKE 'SELECT opens_at FROM offers WHERE id = $1 FOR UPDATE%'`,
        );
        waiting = w.length > 0;
        if (!waiting) await new Promise((r) => setTimeout(r, 20));
      }
      expect(waiting).toBe(true);
      await other.query('COMMIT');

      await expect(attempt).rejects.toMatchObject({ code: 'ALREADY_RESERVED', reservationId: rows[0]!.id });
      expect(await offerCounters(db, offerId)).toMatchObject({ reserved: 0 });
    } finally {
      other.release();
      // The row above was inserted without its counter; do not leave it for later tests.
      await db.query('DELETE FROM reservations WHERE offer_id = $1', [offerId]);
    }
  });

  it('a player holding the last units is told ALREADY_RESERVED, not SOLD_OUT', async () => {
    const offerId = await createOffer(db, { stock: 2, opensAt: T0, now: T0 });
    await reserve(deps(), { offerId, playerId: p(6), quantity: 2 });
    await expect(reserve(deps(), { offerId, playerId: p(6), quantity: 1 })).rejects.toMatchObject({
      code: 'ALREADY_RESERVED',
    });
    await expect(reserve(deps(), { offerId, playerId: p(7), quantity: 1 })).rejects.toMatchObject({ code: 'SOLD_OUT' });
  });

  it('the sweeper skips an offer that a request is holding, and catches it next pass', async () => {
    const c = new FakeClock(T0);
    const offerId = await createOffer(db, { stock: 5, opensAt: T0, now: T0 });
    await reserve(deps(c), { offerId, playerId: p(5), quantity: 1 });
    c.advanceMinutes(5);

    // The sweeper covers every offer, and earlier tests here left expired reservations
    // too, so check this offer's counters rather than the sweeper's total.
    await withTransaction(db, async (tx) => {
      await tx.query('SELECT 1 FROM offers WHERE id = $1 FOR UPDATE', [offerId]);
      // Runs on another connection; it must skip this offer instead of waiting for the lock
      // (if it waited, this test would hang until the statement timeout).
      await sweepExpired(deps(c));
    });
    expect(await offerCounters(db, offerId)).toMatchObject({ reserved: 1 });

    await sweepExpired(deps(c));
    expect(await offerCounters(db, offerId)).toMatchObject({ reserved: 0 });
  });
});
