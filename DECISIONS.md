# DECISIONS

## 1. Inventory and concurrency

How stock is kept from going negative (and `sold + reserved` from exceeding `stock`)
under parallel requests.

- **Options considered:**
  - Atomic conditional `UPDATE ... WHERE stock - sold - reserved >= q` alone.
  - Pessimistic row lock (`SELECT ... FOR UPDATE`) on the offer.
  - Optimistic version column with retry on conflict.
  - `SERIALIZABLE` isolation with retry on serialization failure.
  - Redis counter / Lua script in front of the database.
  - No counters: compute free stock by summing active reservations on every request.
- **Choice:** counters `reserved` and `sold` on the offer row, three layers deep
  (`backend/src/reservations/service.ts`):
  1. `SELECT ... FOR UPDATE` on the offer row: every writer of one offer queues here.
  2. One statement takes the units and creates the reservation:
     `WITH taken AS (UPDATE offers SET reserved = reserved + q WHERE ... AND stock - sold - reserved >= q RETURNING id) INSERT INTO reservations ... SELECT ... FROM taken`.
     It takes all `q` units or none (all-or-nothing); if no row matches, nothing is inserted.
  3. `CHECK (sold + reserved <= stock)`, `reserved >= 0`, `sold >= 0` in the schema: a
     buggy query cannot commit oversold stock, the transaction fails instead.
  A partial unique index allows one active reservation per player per offer (no hoarding,
  a double click holds units once).
  Proof: 200 parallel reservations from 200 players on 20 units give exactly 20 successes
  and 180 `SOLD_OUT` (`test/required/no-oversell.test.ts`, 50 real DB connections). With
  the stock condition removed, the CHECK constraint still stopped the oversell.
- **Trade-off accepted:** writes to one offer are serialized on its row. Any design with a
  counter on one row serializes anyway; the explicit lock costs nothing extra and gives every
  write path the same lock order (offer, then its reservations), so there are no deadlocks.
  Throughput per offer is bounded by one short transaction at a time, which is fine at this
  scale. Optimistic and `SERIALIZABLE` turn a hot drop into a retry storm; Redis adds a
  second source of truth that must be kept consistent with Postgres; summing reservations
  on every request makes the invariant impossible to enforce with a CHECK constraint.

## 2. Reservation expiry

Where reservation state lives and how expiry fires.

- **Options considered:**
  - Redis key with TTL (state outside the database, expiry events are not reliable).
  - Database scheduler (`pg_cron`: an extension, extra infrastructure).
  - Background sweeper only (correctness would depend on its timing).
  - Lazy expiry on access only (units of an untouched offer would stay held).
  - Computing "active" from `expires_at` on every read without ever releasing.
- **Choice:** state lives in Postgres (`reservations.status`, `expires_at`). A reservation
  holds units in the window `[created_at, expires_at)`; `expires_at = now + 5 min`
  (`RESERVATION_TTL_MINUTES`), never extended. Units are released by one function,
  `releaseExpired`, under the offer lock, from two places:
  - lazily at the start of every reserve on that offer, so a new reservation always sees
    expired units as free, independent of any background job;
  - by a sweeper every 5 s (`SWEEPER_INTERVAL_MS`), so units return even if nobody touches
    the offer. It uses `FOR UPDATE SKIP LOCKED` and never waits behind live traffic; it is
    safe to run on several instances.
  `WHERE status = 'active'` makes release happen at most once per reservation.
  All times come from the injected `Clock`; SQL never calls `NOW()`.
  Proof: `test/required/expiry.test.ts` (controlled clock, no waiting): units are held
  until one second before `expires_at`, released at `expires_at`, by both paths, once.
- **Trade-off accepted:** between sweeper passes the `reserved` counter of an untouched
  offer can include expired reservations for up to 5 s, so displayed stock may lag. It can
  only under-report free stock, never oversell; the offer list can correct it on read.
  Expired rows are kept (status `expired`) as history instead of being deleted.

## 3. Webhooks

How webhooks are made idempotent, and what happens when a `succeeded` webhook arrives
after the reservation already expired and the units were resold.

- **Options considered:** _TBD_
- **Choice:** _TBD_
- **Trade-off accepted:** _TBD_

## AI workflow

### How Claude was set up

_TBD_

### Example where Claude was wrong and how it was caught

_TBD_
