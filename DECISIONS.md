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
  2. One conditional statement takes the units (`takeUnits` in `src/inventory/stock.ts`):
     `UPDATE offers SET reserved = reserved + q WHERE id = ... AND opens_at <= now AND stock - sold - reserved >= q`.
     It takes all `q` units or none (all-or-nothing). The reservation row is inserted in the
     same transaction right after; if either fails, both are rolled back.
  3. `CHECK (sold + reserved <= stock)`, `reserved >= 0`, `sold >= 0` in the schema: a
     buggy query cannot commit oversold stock, the transaction fails instead.
  A partial unique index allows one active reservation per player per offer (no hoarding,
  a double click holds units once).
  **Per-player limit** (optional item): at most 3 units of one offer per player, counting
  the active reservation and confirmed orders (`src/inventory/limits.ts`). It is counted
  inside the same transaction, after the offer lock, so two parallel requests of one player
  are serialized and the second sees the first one's units; a check before the lock would
  let both pass. `refund_required` orders do not count (the player got no units). A late
  payment applies the same rule under the same lock: if the player meanwhile reserved or
  bought again and these units would go over 3, the order is `refund_required`, exactly
  like a late payment for resold units. Proof: parallel reserves, and parallel late
  webhooks of the same player (8 players x 2 payments of 2 units: exactly 8 confirmed, 8
  refund_required, nobody above 3); without the offer lock that test fails.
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
after the reservation already expired and the units were resold. Also: how the webhook is
authenticated and why the amount cannot be tampered with.

- **Options considered:**
  - De-duplicate in memory or in a cache with TTL (lost on restart, not atomic with the
    state change).
  - Record processed event ids in a table in a separate step (a crash between "applied" and
    "recorded" double-applies).
  - Rely only on a unique order per payment (works, but every redelivery runs the full
    business logic and fails on a constraint).
  - Late success: always refund; or always confirm and let stock go negative; or re-take
    stock if free, otherwise mark the order for refund.
  - Authentication: none (rejected, see below), a secret in the URL, mutual TLS, IP
    allow-list, or an HMAC signature over the raw body and a timestamp.
- **Choice:** (`backend/src/payments/webhook.ts`, `signing.ts`, `http/webhook-routes.ts`)
  - **Authenticated webhook, mandatory.** The provider sends
    `X-Signature: t=<unix seconds>,v1=HMAC-SHA256(secret, "<t>.<raw body>")` (Stripe's
    scheme). The store verifies over the exact raw bytes, before parsing, with a
    constant-time comparison, and refuses timestamps more than 5 minutes off its clock
    (replay of a captured request). Missing, malformed, wrong or stale signature → `401`,
    nothing written. The shared secret is required config; the app does not start without it.
  - **Amount integrity, end to end.** The amount is fixed in the payment intent when it is
    created (a retry returns the stored amount, never a re-priced one). The pay link the
    browser carries is signed over payment id, amount, description, return URL and expiry;
    the provider refuses an altered or expired link and re-verifies the form fields on
    submit. The provider reports the charged amount in the signed webhook, and the store
    requires it to equal `payments.amount_cents`; otherwise `422 AMOUNT_MISMATCH`, logged as
    an error, no order, nothing written.
  - **One payment intent per reservation** (`UNIQUE(payments.reservation_id)`, the Stripe
    PaymentIntent pattern). `failed` is not final: the player pays again on the same intent
    while the window is open. `succeeded` is final; a `failed` arriving after it is ignored.
  - **Only the webhook confirms a purchase.** The provider's browser redirect carries the
    outcome for display only.
  - **Idempotency in two layers.** (1) `webhook_events.event_id` is the primary key; the
    event is inserted with `ON CONFLICT DO NOTHING` in the same transaction that applies it,
    so recorded and applied commit together and a redelivery changes nothing.
    (2) The payment state machine plus `UNIQUE(orders.payment_id)` and
    `UNIQUE(orders.reservation_id)`: even a different event saying `succeeded` for the same
    payment cannot create a second order. Duplicates get `200`, so the provider stops
    retrying. A replay inside the 5-minute signature window is therefore harmless too.
  - **Late success.** Under the offer lock the expired reservation is released first, then
    the units are taken again with the same conditional `UPDATE` reservation uses
    (`takeUnits`). Free stock: the order is `confirmed`. Units resold: the order is
    `refund_required` (paid, no units, refund owed), stock is untouched and shown in
    My purchases. The per-player limit applies the same way (DECISIONS 1).
  - **The pay link outlives the reservation** (60 minutes against 5, configurable with
    `PAY_LINK_TTL_MINUTES`). This is deliberate. The link's expiry only stops a stale page
    from being used much later; it does not protect stock. With a real provider a payment can
    complete after the window whatever the store does: the player is already on the
    provider's page, card checks and 3-D Secure take time, and webhooks are retried for
    hours. So a late webhook is unavoidable, and the store must handle it rather than try to
    prevent it: take the units again if they are free (and within the limit), otherwise
    `refund_required`. A link as short as the reservation would only cut off players in the
    middle of paying, and would still not stop a late webhook.
  - **A pending payment never holds units.** Expiry does not look at payments; a webhook
    that never comes changes nothing.
  - **Strict input.** Only `succeeded` and `failed` are accepted. Invalid JSON or fields →
    `400`, non-JSON → `415`, unknown payment → `404`, event id reused for another payment →
    `409`. Each is logged and nothing is written.
  Proof: `test/payment-security.test.ts` (unsigned, wrong secret, body changed after signing,
  malformed header, stale and future timestamps, tampered amount, signed pay link, stored
  retry amount); `test/required/duplicate-webhook.test.ts`; `test/webhook.test.ts`. Each
  security check was disabled once to confirm its tests fail.
- **Trade-off accepted:** one shared symmetric secret for both directions keeps the demo
  simple; a real integration would use separate secrets per direction from a secret store,
  with rotation (accepting two secrets during a switch). A late payment whose units were
  resold ends as `refund_required` instead of being honoured: the player must be refunded
  (no real refunds here), but stock is never oversold. Every webhook takes the offer lock;
  redeliveries are filtered out before that lock.

## 4. Live updates (extra)

- **Options considered:** client polling; SSE fed by Postgres `LISTEN/NOTIFY`; SSE or
  WebSocket fed by Redis pub/sub or a message broker; change data capture (logical
  replication, e.g. Debezium).
- **Choice:** SSE (`GET /api/events`) fed by `LISTEN/NOTIFY`. Triggers on `offers`
  (`stock`, `reserved`, `sold`) and `payments.status` send ids only; `NOTIFY` is delivered
  after commit, dropped on rollback, and reaches every instance that listens. Each instance
  keeps one dedicated `LISTEN` connection (not from the pool), coalesces stock changes for
  200 ms, reads the free stock once per batch and pushes only changed values. Payment events
  go only to the owner's streams. A stream is bound to the session that opened it: deleting
  the session (logout, a new login replacing it, cleanup) sends `NOTIFY session_ended` and
  every instance closes that session's streams; a stream never outlives its session. Global
  and per-IP connection
  limits, a shared heartbeat, a 15-minute stream lifetime (the client reconnects and the
  session is checked again), slow readers dropped, all streams ended in `preClose`. If the
  `LISTEN` connection drops it reconnects and sends `resync` so clients re-fetch.
  A new drop (admin page) is a separate `AFTER INSERT` trigger, `NOTIFY offer_created`, sent
  to every stream as a public `offer` event with only the id: which lists the drop belongs
  in depends on each client's filters, so clients re-fetch their lists (the old results stay
  on screen meanwhile) instead of the server guessing.
- **Trade-off accepted:** no extra infrastructure and exactly the "after commit, every
  instance" semantics, but: `NOTIFY` takes a global lock at commit, which limits very high
  write rates; it does not work through PgBouncer in transaction mode; events sent while an
  instance is disconnected are lost (covered by `resync`, not replayed). At larger scale:
  Redis pub/sub or CDC. SSE over HTTP/1.1 is limited to about 6 connections per origin in
  browsers; HTTP/2 would remove that, but browsers only speak HTTP/2 over HTTPS, and the
  local setup is plain HTTP (see README).

## 5. Caching during a live drop (extra)

**Cache:** offer and car images and the built frontend (CDN, long-lived, content-hashed
file names); the games list (`Cache-Control: public, max-age=300`); the static parts of an
offer (name, price, image, opening time), which never decide anything. If the list itself
had to be cached for anonymous visitors at peak, at most a 1-2 s micro-cache, with live
stock corrected by the SSE stream.

**Never cache:** free stock as an input to a decision (reserve always decides in the
database under a row lock); reservations, payments, orders and My purchases (per player,
`no-store`); sessions and anything behind a cookie; webhook handling and idempotency state;
the server time used for countdowns. Every API response is `Cache-Control: no-store` unless
a route opts in.

## AI workflow

### How Claude was set up

The project was built with Claude Code in one long session; Claude Code wrote the code, tests
and docs. Vlad gave the instructions, read every step report, tested the store in the browser
himself, asked questions and decided every merge. He did not review the code line by line:
that was done by a separate Claude session (below).

- **[CLAUDE.md](CLAUDE.md)** holds the working rules, read in every session: the core
  invariants, the injected `Clock`, Docker-only, English, feature branches merged with
  `--no-ff` and never squashed, and "ask instead of guessing, explain key decisions, admit
  mistakes". A **production-quality rule** was added early (Prompt 5): every decision is
  checked for speed, hardware load and security, with no workarounds, but within the brief's
  scope ("production quality, not production scale"). Re-checking the first step against it
  found three real problems in Claude's own code.
- **[AI_LOG.md](AI_LOG.md)**: every prompt, word for word, written at the start of each turn.
  At the end it was compared with the session transcript: 22 prompts, verbatim, in order.
- **[JOURNAL.md](JOURNAL.md)**: decisions, problems and every caught mistake, written as they
  happened, not reconstructed at the end.
- **Mutation checks**: after the tests pass, the code is broken on purpose (one condition
  removed, one lock dropped) to prove that a test fails. Commit first, then mutate, restore
  with `git checkout`. A mutation that survives means a weak test (fixed) or an equivalent
  change (explained). Every step from the core on ended with mutation checks.
- **Stop before every merge**: each step ended on a pushed feature branch with a report;
  merging into `main` happened only on Vlad's command.

How the work really ran: Vlad works in Russian. A **separate Claude session** turned his
Russian instructions into the English prompts that Claude Code received; AI_LOG.md contains
exactly those texts. The same session did the **line-by-line code review**: read-only, of each
branch before it was merged (from `feat/checkout-webhook` on), and Vlad sent its findings to
Claude Code ([REVIEW_LOG.md](REVIEW_LOG.md)). An excerpt of that session, with Vlad's messages
in Russian, is in [AI_REVIEW_SESSION.md](AI_REVIEW_SESSION.md). Vlad's own browser testing and
questions started several fixes and one audit.

### Where Claude was wrong and how it was caught

Briefly; full entries are in JOURNAL.md under "AI mistakes caught".

**Found by the independent review**

- **Unauthenticated webhook and tamperable amount.** Anyone could post `succeeded` for their
  own payment, and the amount travelled through the browser unchecked: pay 1 cent, get the
  order. Fixed with HMAC-signed webhooks, a signed pay link and the charged amount checked
  against the stored one (`fix/payment-security`: `32914eb`, `2bc08d6`, `a780949`, `98a2d39`).
- **The live stream outlived logout.** The SSE stream was bound to a player, not a session, so
  after logout the next player in the same tab could receive the previous player's payment
  events. Claude had listed this as an "accepted trade-off" instead of seeing a data leak.
  Streams are now bound to the session (`b1d5b3d`).
- **An older live value overriding a fresher list** of free stock (`34dc391`).

**The hang audit, started by Vlad's question "can the test command hang?"**

The question was Vlad's (Prompt 12). Claude Code ran the audit, by experiment; the review
session checked the audit against the code before the fixes were made, and then reviewed the
fixes (`fix/timeouts`). What it found had been missed in Claude's own earlier work:

- **`requestTimeout` silently did nothing** on Node 24: Fastify assigns its own value to the
  server, so the limit has to be passed in two places. Found by experiment while fixing the
  request timeout (`293cf75`).
- **The rest of the hang audit**: no client-side query timeout, no idle-in-transaction limit,
  no shutdown deadline, a second SIGTERM running shutdown twice, the provider dropping
  webhooks on 401, no limit on the whole test run (`98ad0cf`, `7e0fa81`, `0e4df62`,
  `8476f35`, `9cdbc63`).

**Claude's own caught mistakes**

- **`TRUST_PROXY=1`**: Claude assumed it meant "one proxy in front"; a test showed it returned
  the proxy's own address, so all clients shared one login limit. Replaced by trusted ranges,
  nginx overwriting the header and the backend not published (`982168d`, `52ca267`).
- **A red test in a commit**: `git commit` chained with `&&` after a test run piped through
  `grep`, whose exit code was not the tests'. A failing test was committed (`322bd77`) and
  fixed in the next commit (`c3e387b`); since then commits are made only when the output says
  all tests passed.
- **A mutation run erased uncommitted work** (`pool.ts`): hence "commit, then mutate".
- **A late payment could break the per-player limit** (reserve 3, let it expire, reserve 3
  again, both payments succeed); found while building the limit and closed under the same
  offer lock, with a parallel-webhook test (`b7901d9`, `2171f83`).
- Smaller ones: a staged deletion in the wrong commit (redone before pushing), two clocks in
  the browser, a millisecond boundary, weak tests found by mutation, header overflow on
  375 px screens, `npx prettier` from outside the project, DECISIONS describing a statement
  the code did not use.

**Found by Vlad's own testing**

- A coin used as a game icon (`f030d80`), the page flashing on the first filter change
  (`31208de`), and reservations that could not be found after leaving their page
  (`feat/store-home`).
