# JOURNAL

Working journal for DropVault Lite: key decisions, problems and how they were solved,
and cases where Claude was wrong and it was caught (source for the AI workflow section
in `DECISIONS.md`).

## Key decisions

- **2026-12-10. Working rules fixed in `CLAUDE.md`.** Local-only Docker Compose (no cloud,
  no external services, no keys), React + TS (Vite) / Node.js + TS / PostgreSQL, English
  everywhere, feature branches with `--no-ff` merges and no squash, no commits without
  an explicit command, all prompts logged verbatim in `AI_LOG.md`.
- **2026-12-10. Time through an injected `Clock`.** No `Date.now()` in backend business
  logic and no `NOW()` in SQL, so expiry can be tested deterministically without real waiting.
- **2026-12-10. Plan approved.** Order of work: setup → DB schema and seed → reservation
  core with both required tests (before any UI) → checkout + mock provider + webhook →
  auth and My purchases → frontend → docs → optional items. One feature branch per step.
- **2026-12-10. Inventory = counters on the offer row + DB CHECK constraints.**
  `reserved >= 0`, `sold >= 0`, `sold + reserved <= stock` are enforced by PostgreSQL as a
  second line of defense behind the application's conditional `UPDATE`.
- **2026-12-10. Late `succeeded` webhook (reservation already expired): hybrid.** If there is
  free stock, take it atomically and confirm the order; otherwise the order gets status
  `refund_required` and is shown in My purchases. It must reuse the same atomic conditional
  `UPDATE` as reservation, not a separate stock-taking path.
- **2026-12-10. Git bootstrap.** The first commit (working docs) goes straight to `main`;
  everything after that goes through feature branches merged with `--no-ff`.
- **2026-12-10. AI_LOG starts at prompt 0** (the clone request), so the log is complete and in order.
- **2026-12-10. Webhook HMAC signature (fixed dev secret in compose): yes, but optional.**
  Only after the core and the required tests are done.
- **2026-12-10. Reservation window:** 5 minutes by default, configurable via env variable.
- **2026-12-10. Backend: Fastify + raw SQL via `pg`, no ORM.** Every key query (reservation,
  expiry, webhook) gets a short explanation of what it does and why it is safe under
  parallel requests, so it can be explained live.
- **2026-12-10. Live stock (optional): not decided yet.** Polling vs SSE will be compared
  when we reach the optional items.
- **2026-12-10. Clock rule is enforced by ESLint, not just by convention.** `no-restricted-syntax`
  flags `Date.now()` and `new Date()` (no arguments) everywhere in the backend except
  `src/clock.ts`. `new Date(value)` (parsing) stays allowed. `NOW()` in SQL is still a
  review-only rule.
- **2026-12-10. One backend image for running and testing.** _Superseded below:_ the image
  kept dev dependencies so tests could run in it.
- **2026-12-10. Multi-stage backend image.** `runtime` stage: compiled JS + production deps
  only, runs as the non-root `node` user (267 MB). `test` stage: sources + dev deps, used
  only by the `backend-test` compose service (profile `test`), never shipped.
  Tests: `docker compose run --rm --build backend-test`.
- **2026-12-10. Commit cadence changed.** From `feat/db-schema` on, Claude commits on the
  feature branch as it goes; merging into `main` and pushing still need an explicit command.
  `CLAUDE.md` updated accordingly.
- **2026-12-10. Schema: no timestamp defaults.** No column has `DEFAULT now()`; the app
  writes every timestamp from the Clock. UUID defaults (`gen_random_uuid()`) are fine —
  they do not depend on time.
- **2026-12-10. Double-order protection at the schema level.** `orders.reservation_id` and
  `orders.payment_id` are `UNIQUE`, `webhook_events.event_id` is the primary key.
  `payments.reservation_id` is `UNIQUE` (one payment attempt per reservation) — to revisit
  in the checkout step if retry after a failed payment is needed.
- **2026-12-10. Passwords: Node's built-in scrypt** instead of bcrypt — no native module,
  no extra dependency. Sessions table stores only a SHA-256 hash of the token.
- **2026-12-10. Seed: deterministic, relative to startup time, only into an empty DB.**
  20 drops already live, 9 open 2–15 min after startup (demo), the rest over the next days.
  Restart keeps data; `docker compose down -v` resets it. Trade-off: on a long-running
  volume the "opening soon" drops will eventually all be open — reset fixes it.
- **2026-12-10. Tests use a separate `dropvault_test` database**, created by a Postgres init
  script. Each DB test file drops and re-migrates the schema; test files run sequentially
  (`fileParallelism: false`) because they share the database. Missing `TEST_DATABASE_URL`
  fails loudly instead of skipping.
- **2026-12-10. Payments: one payment intent per reservation, retries inside it (Option C).**
  `UNIQUE(payments.reservation_id)` stays. `failed` is not terminal: it means "last attempt
  failed, can be paid again" while the reservation window is open; `succeeded` is terminal
  and a late `failed` after it is ignored. Pattern: Stripe PaymentIntent (one intent per
  order, idempotency key, many attempts, succeeds at most once). Rejected: one terminal
  attempt (player stuck, dead stock until expiry) and independent payments per
  reservation (real double-charge risk, per-attempt state machine). Transitions are
  implemented in the checkout step.
- **2026-12-10. Pushing.** Feature branches are pushed as work progresses; `main` is pushed
  after every approved merge.
- **2026-12-10. Content: car-themed games from the user's `car-art` folder.** The brief stays
  the source of truth: exactly three categories (single car = `skin`, lineup = `bundle`,
  `currency_pack` without art for now). Make/model/generation go into the offer name
  (search is by name), no separate fields. Offers get an image, games get a cover; only the
  needed images are copied into the repo.
- **2026-12-10. Images are static files served by the frontend, not by Node.** They live in
  `frontend/public/images`; the DB stores root-relative URLs. A CHECK constraint allows only
  `/images/...` paths with jpg/png/webp, so a stored value can never become a `javascript:`
  or third-party URL (relevant once an admin page can create drops). Another CHECK requires
  art for skins and bundles; currency packs have `NULL` and get a drawn coin icon later.
- **2026-12-10. Seed content.** Street Kings (BMW) and Legends Garage (classic icons), each:
  5 currency packs, 10 skins (single cars), 5 bundles (line-ups); same timing/price/stock
  logic as before (20 live, 9 open in 2–15 min, rest over 5 days). Currency names
  "Nitro Coins" and "Garage Credits" are invented for the packs; amounts are written without
  thousands separators so search by "1200" works. Game cover = the manifest's portrait
  `cover` image. Only the 32 images used are in the repo (4.1 MB).
- **2026-12-10. Migration `001_init.sql` edited in place** for the image columns: it was never
  merged or deployed, so a second migration would only add noise. From the first merge to
  `main` on, migrations are append-only.
- **2026-12-10. Reservation core (`feat/reservations`).** Lock order offer → reservations
  for every write path; reserve = lock, lazy expiry, one `UPDATE ... RETURNING` + `INSERT`
  statement; CHECK constraints as the last layer. Expiry: lazy under the lock + sweeper with
  `SKIP LOCKED`; window `[created_at, expires_at)`. Details in `DECISIONS.md` 1 and 2.
- **2026-12-10. One active reservation per player per offer** (migration 002, partial unique
  index). Prevents hoarding by stacking reservations, double-click double holds, and
  side-stepping "no extension" by reserving again before the window ends.
- **2026-12-10. Required tests run at service level, not over HTTP, in this step.** The reserve
  endpoint needs the logged-in player, which comes with the auth step; the HTTP route is
  added there. The duplicate-webhook half of the second required test depends on checkout
  and the webhook handler, so it is written in `feat/checkout-webhook`.
- **2026-12-10. Tests are checked by mutation.** For each required test the protection was
  removed temporarily (stock condition, lazy expiry call) to see the test fail, then restored.
- **2026-12-10. Offer list computes free stock on read** without counting reservations whose
  window has already ended (to be implemented in the offer list step), so displayed stock
  does not lag behind the sweeper.
- **2026-12-10. Checkout and webhook (`feat/checkout-webhook`).** All counter-changing
  statements moved to `src/inventory/stock.ts`; reserve and the late webhook share
  `takeUnits` (the one conditional UPDATE). Checkout uses `INSERT ... ON CONFLICT
  (reservation_id) DO NOTHING` + read on retry. Webhook: event id insert in the same
  transaction → offer lock → payment and reservation lock → state machine. Details in
  `DECISIONS.md` 3.
- **2026-12-10. Webhook HTTP contract.** `POST /api/webhooks/payments`
  `{event_id, payment_id, status}`; extra fields ignored for forward compatibility; 16 KB body
  limit; JSON only. 200 for processed and duplicate, 400/415 invalid, 404 unknown payment,
  409 event id conflict, 500 lets the provider retry.
- **2026-12-10. Mock provider as a separate service** (`provider/`, port 4000). Pay page with
  Succeed / Fail, at-least-once delivery with exponential backoff (stops on permanent 4xx),
  return URL allowlist (no open redirect), escaped HTML and a strict CSP, an intent succeeds
  at most once. State is in memory: it is a mock and the backend does not rely on it.
- **2026-12-10. `ASSETS_BASE_URL`** (empty by default): images can move to S3/R2 behind a CDN
  by changing one variable. No storage service added.
- **2026-12-10. Reserve and checkout HTTP routes come with auth** (they need the logged-in
  player). Until then the end-to-end path was smoke-tested in Docker with a reservation
  and intent inserted directly in the database.
- **2026-12-10. One test command for reviewers:** `docker compose run --rm --build tests`.
  A root `tests.Dockerfile` installs both packages and runs the backend suite (with the
  required tests) and then the provider suite, stopping at the first failure; the exit code
  is passed through. The per-package `test` stages and services were removed.
- **2026-12-10. Demo button on the pay page:** "Pay (deliver webhook twice, demo)" sends the
  same event twice, to show webhook idempotency live without curl.
- **2026-12-10. Sessions (`feat/auth`).** Opaque 256-bit token in an `HttpOnly`,
  `SameSite=Lax`, `Path=/` cookie (`Secure` via `COOKIE_SECURE`, off only for local HTTP);
  only its SHA-256 is stored; fixed 12 h TTL; new token on every login (no fixation);
  logout deletes the row (immediate revocation). Chosen over JWT: revocable, nothing to sign,
  so no secret key to manage.
- **2026-12-10. Login errors are uniform.** Wrong password, unknown user and malformed body all
  get `401 {"error":"INVALID_CREDENTIALS","message":"Invalid username or password"}`. An
  unknown username is still checked against a dummy scrypt hash, so timing does not reveal
  which usernames exist.
- **2026-12-10. Brute-force protection in Postgres** (`login_throttle`, migration 003):
  fixed 15-minute windows, 5 failures per username, 20 per IP (configurable). The attempt is
  counted atomically before the password check (race-free, and a blocked attempt costs no
  scrypt). Success resets the username counter and returns the attempt to the IP. Unknown
  usernames are throttled too. Blocked → `429` with `Retry-After`. Trade-off: a per-username
  limit lets an attacker lock a known username for 15 minutes (a temporary lock is the
  accepted price; CAPTCHA or progressive delay would be the next step).
- **2026-12-10. CSRF: needed, because the session is a cookie.** Three layers: `SameSite=Lax`;
  JSON-only API (a cross-site form cannot send JSON, a cross-site fetch with JSON needs a CORS
  preflight that is never granted); and an origin check on every unsafe method —
  `Sec-Fetch-Site` must be `same-origin`/`none`, otherwise `Origin` must equal `APP_ORIGIN`.
  Requests with neither header are non-browser clients and cannot carry a victim's cookie.
  No CSRF token: it would defend the same threat. The webhook is exempt (server-to-server).
- **2026-12-10. Client IP behind a proxy:** `TRUST_PROXY` (Fastify `trustProxy`), empty by
  default. Must be set when nginx fronts the API, or every login would count against the
  proxy's IP. To be configured in the frontend step.
- **2026-12-10. Player routes take the player only from the session** and scope every query by
  it: another player's reservation, payment or order is a plain 404. My purchases uses keyset
  pagination (`created_at, id`), at most 50 per page, no `COUNT(*)`.
- **2026-12-10. One test command:** `docker compose run --rm --build tests`; the HTTP version of
  the 200-parallel-reserves test is in `test/required/no-oversell-http.test.ts`.
- **2026-12-10. Payment security (`fix/payment-security`).** Mandatory HMAC-SHA256 webhook
  signature over raw body + timestamp (5-minute tolerance, constant-time comparison, 401 and
  nothing written otherwise); signed pay links with expiry (60 min, `PAY_LINK_TTL_MINUTES`);
  amount in the signed webhook checked against `payments.amount_cents` (422, no order);
  checkout retry returns the stored amount. Shared dev secret in compose
  (`PAYMENT_PROVIDER_SECRET`, required, at least 32 characters). The webhook route keeps
  the raw body (encapsulated JSON parser) because the signature covers the exact bytes.
- **2026-12-10. Layering (from the same review).** Player read queries moved from
  `store-routes.ts` into `store/queries.ts`; one shared `isUuid` instead of copies.
  Routes now only parse, call a service or a query, and shape the response.
- **2026-12-10. Webhook timestamp tolerance stays at 300 s** (Stripe's default). Replay inside
  the window is harmless (event ids are idempotent, the body cannot change); the window
  bounds clock skew and how long event ids must be remembered. A much smaller window would
  reject legitimate webhooks on clock skew; the provider now retries 401 for that reason.
- **2026-12-10. Nothing waits forever (`fix/timeouts`).** Pool: `query_timeout` 15 s (client
  side, above `statement_timeout` 10 s), TCP keepalive, `idle_in_transaction_session_timeout`
  15 s. HTTP: request timeout 30 s (slowloris). Shutdown: steps run once, in order, isolated,
  with an 8 s hard deadline below Docker's 10 s grace; SSE streams must end in a `preClose`
  hook. Provider: shutdown deadline, retries 401, reads every response body. Tests: explicit
  Vitest timeouts and a hard per-suite limit in `scripts/run-tests.sh`. Compose: restart
  `unless-stopped`, explicit `stop_grace_period`. No durable delivery queue in the mock
  provider (README says a real one would have it).
- **2026-12-10. Offer list (`feat/offers-api`).** `GET /api/offers`: search by name (ILIKE
  with `%`, `_` and `\` escaped; trigram GIN index), filters by game, category, opening
  date range (inclusive) and live only; pages of 12 (max 30) with a keyset cursor. Sort:
  live drops newest first, then upcoming soonest first, as two keyset segments on
  `(opens_at, id)`; the segment boundary (`asOf`) is frozen in the cursor so a drop that
  opens mid-scroll is not repeated or skipped. Free stock on read excludes reservations whose
  window has ended. Images through `ASSETS_BASE_URL`; `serverTime` in the response.
  `GET /api/games` is cacheable; all other API responses default to `no-store`.
- **2026-12-10. Live updates over SSE with `LISTEN/NOTIFY`.** See `DECISIONS.md` 4. The hub is
  created by `buildApp` only when `live: true` (production), so most tests open no streams.
  Client contract for the frontend: open the stream, re-fetch the list on `hello`/`resync`,
  then apply events. Behind nginx, `TRUST_PROXY` must be set or the per-IP stream limit (like
  the login limit) would see only the proxy's IP.
- **2026-12-10. SSE streams are bound to their session.** `NOTIFY session_ended` from a trigger
  on session delete (migration 005) closes that session's streams on every instance; a new
  login deletes the session it replaces; a stream's lifetime is capped by its session expiry.
- **2026-12-10. No HTTP/2 locally.** Browsers use HTTP/2 only over HTTPS and the local setup is
  plain HTTP, so the ~6 connections per origin limit of HTTP/1.1 applies; documented in the
  README.
- **2026-12-10. Frontend foundation (`feat/frontend-foundation`).** React 19 + Vite + TS,
  Tailwind CSS (instead of CSS Modules, as requested), TanStack Query for server state,
  react-router, zod for the login form and for every API response and SSE event. Built
  frontend served by unprivileged nginx on :8080 (strict CSP, immutable hashed assets, SSE
  without buffering, upstream re-resolved through Docker DNS). The backend is no longer
  published on the host.
- **2026-12-10. No shared schema package (for now).** The backend validates requests, the
  frontend validates responses and events: the overlap is small. A shared package needs npm
  workspaces, one root lockfile and root build contexts for three Dockerfiles; mid-project
  that risks the "runs from a clean clone" check for little gain. Response shapes are pinned
  on both sides by tests (backend route tests, frontend contract tests). If the contract
  grows, the next step is a workspace package (or OpenAPI generation).
- **2026-12-10. Live stock: own keyed store instead of Zustand.** Per-offer listener sets with
  `useSyncExternalStore`: an SSE event notifies only that offer's subscribers (O(1)); with a
  Zustand selector per card every update runs every card's selector (O(cards)) before React
  skips unchanged ones. ~40 lines, none of Zustand's extras needed. Render isolation is tested.
- **2026-12-10. Time in the browser.** Offset to server time from every `serverTime`, keeping the
  sample with the smallest round trip; one shared 1 Hz ticker aligned to server seconds;
  countdowns re-render each second, "has it opened" re-renders once. Countdowns are not read
  out every second: digits `aria-hidden`, screen readers get a static absolute time.
- **2026-12-10. SSE client.** One stream per tab, re-opened when the session changes; own backoff
  with jitter when `EventSource` gives up (non-200); closed after 60 s in a hidden tab.
  After `hello`/`resync` only data loaded before (or in the same millisecond as) the stream,
  or still loading, is re-fetched.
- **2026-12-10. Coins and game art from the API** (migration 006): `offers.coins` (pack amount,
  bundle bonus, none for cars, enforced by CHECK), game cover/logo/backdrop/coin URLs (SVG
  allowed only for logo and coin). Backfill for existing volumes. Bonus coins on 3 bundles
  per game. `ALREADY_RESERVED` returns the existing reservation id.
- **2026-12-10. Coin art fix in our copy:** the bottom rim text rendered upside down (its arc
  ran right to left); the arc was reversed and its radius grown by the cap height.
- **2026-12-10. Client IP behind nginx:** `TRUST_PROXY=uniquelocal`, safe only with nginx
  overwriting `X-Forwarded-For` and the backend port unpublished. Verified end to end:
  forged headers through nginx all count against the real client address.
- **2026-12-10. Free stock shown = the newer reading by server time** (live event or list), not
  always the live one. Each reading keeps its `serverTime`; late, older events are ignored.
- **2026-12-10. Coins are currency, not a game mark.** Coins appear only on coin packs and on the
  bundles' bonus badge; a game is marked by its logo or its name.
- **2026-12-10. Store screens (`feat/frontend-store`).** Game picker (tiles link to
  `/offers?game=`), offer list with every filter in the URL (invalid values fall back to no
  filter; calendar days sent as the player's own day boundaries; an inverted range is not
  sent), 12 per page with an IntersectionObserver 600 px ahead, skeletons built from the same
  layout as the cards (fixed 16:10 media, fixed row heights). Cards: game logo badge, coin fan
  (1/2/3/5/7 coins by the pack's `coins`, all one image URL) with the amount, bonus badge on
  bundles, live stock meter, countdown that flips the card to "Reserve" by itself, quantity
  capped by what is left. Reservation page with a large countdown and expiry by time; Pay
  sends the browser to the signed pay link; the return page ignores the redirect and waits for
  the webhook's status (live event, polling for 2 minutes as fallback). My purchases with
  infinite scroll. Every API error code has a player-facing message.
- **2026-12-10. Demo setting:** `RESERVATION_TTL_MINUTES` can be overridden when starting Compose
  (default 5) to show an expiring reservation without waiting five minutes.
- **2026-12-10. Manual walkthrough (fresh stack, 1-minute window), all passed:** a drop opened
  while watched (the card switched to Reserve without a reload); a purchase confirmed by the
  webhook; the demo double-delivery gave `order_confirmed` + `duplicate_event` and one order;
  an unpaid reservation expired on screen and its unit came back (12 of 12); a payment sent
  after expiry, when another player had taken the last unit, became `refund_required` with
  the other player's hold intact. For that last one the offer's stock was lowered to 1 in the
  database first (two players can hold at most 6 units).
- **2026-12-10. Demo data for refund_required:** one live, single-unit rare car ("Porsche 911
  901") in the seed; the README walks through sold out and a payment after a resale with a
  1-minute window, without touching the database (verified end to end).
- **2026-12-10. "Did you mean" (`feat/store-polish`).** When a fresh search has no substring match,
  the API returns the closest names by pg_trgm word similarity (`match: "similar"`), with all
  other filters, best first, one page; served by the trigram GIN index via `<%` with
  `SET LOCAL pg_trgm.word_similarity_threshold`. Threshold 0.4, measured on the catalogue:
  typos 0.57-0.91, unrelated words ~0.17. Known limit: a swap inside a 3-letter word ("bwm").
- **2026-12-10. Loading without flicker.** `useDelayedFlag`: a cue appears only after 150 ms and
  then stays at least 300 ms (first-load skeletons, next-page skeletons, search spinner, the
  "updating" cue). Filter changes keep the previous results on screen (`keepPreviousData`),
  dimmed with a thin progress line, instead of swapping the grid for skeletons.
- **2026-12-10. Search details.** Matched text highlighted (plain string comparison, no regex
  from user input); not on results kept from the previous search; Esc clears the field at
  once; quiet staggered fade-up for newly mounted cards (`motion-safe`, 35 ms steps, capped);
  every select has an inset arrow (`.select-field`).

- **2026-12-10. Admin page (optional item).** A `role` column (`player` | `admin`, CHECK) and a
  seeded `admin` account. The role is read from the database with the session on every
  request (a role change applies at once); `/api/admin/*` answers 401 without a session and
  403 for a player, and the same cookie, throttle and CSRF guard apply. The client uses the
  role only to show the link and the page, and loads the admin code on demand.
  Create a drop: zod with the same category rules as the CHECK constraints (readable field
  messages; the database stays the last line). Images: no uploads; the backend cannot see
  the frontend's files, so the allowed set is the art already used by that game's offers, a
  set known to exist and to belong to the game (checked again in the insert transaction).
  `offers.created_by` records the admin. Orders: one keyset-paginated query over a new
  `(created_at, id)` index, optional status filter, `refund_required` highlighted.
  New drops live: the stock trigger fires on UPDATE only, so an `AFTER INSERT` trigger sends
  `NOTIFY offer_created` (after commit, nothing on rollback, every instance); the hub sends a
  public `offer` event with the id; clients invalidate their offer lists. No editing or
  deleting (not a back office).

- **2026-12-10. Store home step (user's own testing).** One list of my active reservations
  (`GET /api/me/reservations`, own only, ended-but-unswept ones left out) feeds the header
  counter, the block on My purchases and every card. The same response carries the units I
  own per drop, so the card can cap the quantity picker without a request per card; both
  lists are bounded by the catalogue (one row per offer). Two queries one after the other on
  one connection, not in parallel: this request comes with every logged-in page, and a second
  pooled connection per request costs more than one extra local round trip.
  Cards read only their own slice (`select`), so a re-fetch re-renders only the card whose
  reservation changed (test with a Profiler). Expiry: the shared ticker drops a reservation
  at its last second, then the list is re-read. Paid: the live payment event re-reads it.
  One shared Pay button (reservation page, card, My purchases).
  Per-player limit: counted under the offer lock (see DECISIONS 1); `refund_required` not
  counted; a late payment over the limit becomes `refund_required` (my decision, flagged).
  Home shelves: a new `upcoming=true` filter, the second segment of the existing sort on
  its own (same index and cursor; exclusive with `live`). Shelves are small queries under
  the `offers` key, so new-drop events and reconnects refresh them; when the nearest
  upcoming drop opens, the shelves re-read and it moves to Live now.

## Problems and solutions

- **2026-12-10. TypeScript 7 vs typescript-eslint.** The latest TypeScript is 7.0.2, but
  `typescript-eslint` 8.75 supports `typescript >=4.8.4 <6.1.0`. Pinned `typescript@~6.0.3`
  so linting works. Checked via the peer dependency range before installing.
- **2026-12-10. Postgres init scripts run only on a fresh volume.** The test DB init script
  did not exist on the volume created during setup, so `docker compose down -v` was needed
  once. Documented in the commands; a fresh clone is unaffected.
- **2026-12-10. Hidden deadlock risk in the first expiry design.** Releasing expired
  reservations with a plain `UPDATE reservations ... WHERE offer_id = ...` from two
  transactions can lock several reservation rows in different orders and deadlock.
  Solved by always locking the offer row first, which gives every writer one lock order.
- **2026-12-10. Fastify parses `text/plain` by default.** A non-JSON webhook body reached
  validation and got a misleading `400 INVALID_WEBHOOK`. Found by the "not JSON at all" test.
  The API is JSON-only now: the text parser is removed and such requests get `415
  MALFORMED_BODY`.
- **2026-12-10. `ALREADY_RESERVED` vs `SOLD_OUT`.** A player holding the last units got
  `SOLD_OUT` on a second reserve, because the stock check ran before the insert that hits the
  unique index. Found by the new HTTP route test. Fix: under the offer lock, check for the
  player's active reservation before taking stock; the index stays as the last layer.
- **2026-12-10. Fastify's `requestTimeout` had no effect on Node 24.** Node enforces the
  request timeout only when it is passed to `http.createServer`; Fastify sets
  `server.requestTimeout` afterwards (default 0), which neither enables it nor keeps a value
  passed earlier. Found because the new slowloris test failed. Isolated with plain Node
  probes, fixed by setting the value both in Fastify's `http` options and in `requestTimeout`.
- **2026-12-10. Vitest does not bound loading a test file.** A file whose top-level code never
  finishes hangs the whole run (tests and hooks are bounded, that is not). Found by
  experiment; fixed with an outer per-suite `timeout` and proven with a hanging file
  (fails after the limit with exit 143).
- **2026-12-10. `kill -9 1` inside a container does nothing.** The kernel ignores signals to
  PID 1 that it has no handler for, even SIGKILL from inside, so it is not a crash
  simulation. The restart policy was verified by letting the process exit on its own.
- **2026-12-10. The command-safety check refused a large heredoc** (it could not parse the
  embedded SQL/TypeScript with certainty). Nothing was deleted; the files were written with
  the editor tool instead.
- **2026-12-10. Copied files kept mode 600** from the source folder; nginx (uid 101) could not
  have read them. Noticed before the first container build; set to 644.
- **2026-12-10. The race path in `reserve()` is unreachable**, verified in psql: an uncommitted
  reservation insert holds `FOR KEY SHARE` on the offer through its foreign key, which
  conflicts with `FOR UPDATE`. The unique-index catch stays as documented defense in depth
  (it becomes reachable only if the lock were relaxed to `FOR NO KEY UPDATE`).
- **2026-12-10. The flash on the first "Live now only" (user's report), measured.** A
  MutationObserver on the grid showed: 11 ms after the click all 12 cards were removed and 12
  skeletons inserted; at 26 ms (a 15 ms local response) the skeletons were removed and 12 new
  card nodes mounted, images decoded again. Cause: a new query key has no data, so the page
  took the "loading" branch and React unmounted every card. Only the first time, because the
  second time the key is cached. After the fix the same measurement: no skeletons, only the 2
  cards that left the results removed, 0 added, the 10 others the same DOM nodes.
- **2026-12-10. A parameter Postgres could not type.** The first "did you mean" query bound `$2`
  without using it (only "live only" did), and Postgres rejects an untyped unused parameter
  (500). Found by the first test run; the query now binds exactly what it uses.

- **2026-12-10. The admin account on an existing database.** The seed runs only on an empty
  database, so a volume from before this step has no admin. Not patched with a migration (it
  would need a password hash in SQL); a fresh start creates it, and the README says to run
  `docker compose down -v` once.

- **2026-12-10. Tests vs TanStack Query's notify timer.** With global fake timers, query cache
  updates never reached components (they are delivered on a zero-delay timer). Fake timers
  are now used only in tests where time passes; others wait for the update with findBy.
- **2026-12-10. A test's fake API sent the real current time** as `serverTime`; the client
  synced its clock to it and an "upcoming" card looked already open. The fake API now stamps
  the test's own time.

- **2026-12-10. Final check from a clean clone (docs/final).** Cloned the pushed branch into a
  temporary folder and ran it as a separate Compose project on other host ports, so the
  developer's stack and database were untouched. The build took 13 s (base images and npm
  packages were cached locally) and the store answered 3.8 s after `up`: migrations 001-008,
  seed, live listener, no restarts. Over HTTP: the three test logins and roles, admin 200 and
  player 403 on the admin API, then reserve, checkout, the signed pay page, payment, webhook,
  a confirmed order in My purchases. The one test command passed (190 + 22 + 84) both after
  the stack was up and on a fresh volume before anything else was started. Nothing needed
  fixing. AI_LOG was compared with the session transcript: 22 prompts, verbatim, in order (five
  differ only by the app's paste wrapper; one was stored as a queued message).

## AI mistakes caught

- **2026-12-10. Gaps found when re-checking `feat/db-schema` against the new
  production-quality rule** (not fixed yet, waiting for approval):
  1. Backend image runs as `root` and ships dev dependencies and sources into the runtime
     image (done to reuse the image for tests). Should be multi-stage: a non-root runtime
     stage with production deps only, and a separate test stage.
  2. `seedIfEmpty` hashes both seed passwords (scrypt, CPU-heavy by design) on every
     startup, even when the DB is already seeded and the result is thrown away.
  3. The `pg` pool uses library defaults: no `connectionTimeoutMillis`, so under pool
     exhaustion a request waits forever instead of failing fast; size not configured.
  How caught: the user added the "production quality" rule and asked to re-check
  decisions; Claude re-read its own setup and schema code.
  Fixed in `feat/db-schema`, one commit each: multi-stage image with non-root runtime and a
  `backend-test` service; seed does a cheap `EXISTS` check first and hashes only when it
  seeds (and inserts rows in batches with `unnest`); pool has explicit size, connection
  timeout and `statement_timeout`. While fixing the pool, one more gap surfaced: a
  `pg.Pool` without an `'error'` listener crashes the process when an idle connection
  drops. Added the listener in the same commit.
- **2026-12-10. Non-isolated tests.** Claude's first expiry and sweeper tests shared offers
  and reservations between tests and asserted the sweeper's global total. Caught twice:
  a sweeper test failed with "expected 7 to be 0" (leftovers of earlier tests in the file),
  and in a mutation run the sweeper test failed although the sweeper path was intact.
  Fixed: the required expiry test truncates offers and reservations before each test; the
  rule test checks per-offer counters. A mutation re-run now fails exactly the tests of the
  broken path.
- **2026-12-10. Wasteful idempotent insert in checkout.** Claude first wrote
  `ON CONFLICT (reservation_id) DO UPDATE SET id = payments.id` to get the existing row back.
  Caught in self-review against the quality rule: it writes a new row version and locks the
  payment on every retry for nothing. Replaced with `DO NOTHING` plus a read only on conflict.
- **2026-12-10. Missing edge case: event id reused for a different payment.** The first
  webhook version would have treated it as a harmless duplicate and hidden a provider bug.
  Caught in self-review; now it is a `409 EVENT_ID_CONFLICT`, logged, nothing written.
- **2026-12-10. A staged file deletion slipped into the wrong commit.** `git rm` of the old
  sweeper was still staged when Claude committed the auth routes, so that commit deleted
  `sweeper.ts` while `index.ts` still imported it (the commit did not build). Caught by
  reviewing `git show --stat` of the new commits. Fixed before pushing: the three local
  commits were redone with the right contents, and every new commit was type-checked in
  isolation.
- **2026-12-10. Lock-order deadlock in login success.** The first `registerLoginSuccess` locked
  the username row, then the IP row, the reverse of `registerLoginAttempt`. Caught in
  self-review; now two single-row autocommit statements.
- **2026-12-10. Test isolation, again.** In the first CSRF tests a forged logout that got
  through (in a mutation run) deleted the shared session and made an unrelated test fail.
  Fixed with a fresh session per test. Lesson applied: every test that mutates shared state
  gets its own fixture.
- **2026-12-10. Two serious payment security holes, caught by an independent review of
  merged code (by the user, not by Claude).**
  1. *Unauthenticated webhook.* The webhook accepted any well-formed request. A player sees
     their `payment_id` in the pay link and the backend is reachable on port 3000, so they
     could post `succeeded` for their own payment and get the item without paying. Claude had
     planned the HMAC signature as an optional extra and wrote in `csrf.ts` that the webhook
     was "authenticated by what it references", which was false: a payment id is not a
     credential.
  2. *Tamperable amount.* The pay link carried `amount_cents` in plain text, the provider
     trusted it, and the webhook carried no amount. Changing it to 1 cent in the URL would
     have produced a confirmed order at full price.
  Why Claude missed it: it treated the provider as trusted and the browser link as display
  data, and checked webhook *idempotency* thoroughly but never asked "who can send this?".
  Fixed with signed webhooks, signed pay links and an amount check; tests cover each attack,
  and each check was disabled once to confirm its tests fail. Rule added to `CLAUDE.md`:
  every server-to-server endpoint is authenticated, and nothing that passes through the
  browser is trusted for money.
- **2026-12-10. Several hang points, found from the user's question "can the test command
  hang?"** (not by Claude's own review). Claude had bounded statements and pool waits but not:
  an unreachable database (no client-side `query_timeout`), a transaction left open, a slow
  request body, shutdown (no deadline, `app.close()` waits for every request, a second
  SIGTERM ran it twice), the provider waiting ~45 s for retries on shutdown and dropping
  webhooks on 401, and the test command itself. The audit was done by experiment (Vitest
  hang cases, Fastify/Node timeouts, a lock-wait probe) and every fix has a test and a
  mutation check.
- **2026-12-10. A mutation run erased uncommitted work.** Claude's mutation script restores a
  file with `git checkout`; it ran on `pool.ts` before that file was committed, so the restore
  brought back the old version and the new code was lost. Noticed in the next run (pattern
  not found) and from `git status`. Rewritten from the session, committed, re-run. The script
  now refuses to mutate a file with uncommitted changes, and the rule is: commit, then mutate.
- **2026-12-10. A logger workaround in `index.ts`.** Claude first built the live hub before the
  app existed and passed it a late-bound logger through a mutable adapter. Caught in
  self-review against the "no workarounds" rule: `buildApp` now creates the hub with
  `app.log` and exposes it as `app.live`.
- **2026-12-10. An ineffective mutation.** To check that the tests depend on the payment
  trigger, Claude's first mutation renamed the trigger instead of disabling it, so all tests
  passed. Noticed because a passing mutation is suspicious; redone as `WHEN (false)`, which
  the tests catch. A mutation only proves something if it really removes the behaviour.
- **2026-12-10. SSE stream bound to a player instead of a session (found by the user's review).**
  The player was resolved once on connect, so after logout the stream kept that player for up
  to 15 minutes, and if another player logged in in the same tab, the old stream kept
  receiving the previous player's payment events. Claude had listed this as an accepted
  trade-off ("a logged-out player's stream keeps receiving their events") instead of seeing it
  as a data leak between players on a shared device. Fixed: streams are bound to the session,
  closed on every instance when it ends, a login replaces the previous session, and a stream
  never outlives its session. Tests and four mutation checks.
- **2026-12-10. Wrong assumption: `TRUST_PROXY=1` (a hop count).** Claude assumed Fastify's
  numeric `trustProxy` meant "one proxy in front". A test showed the per-IP limit still lumped
  different clients together; a probe showed `trustProxy: 1` yields the proxy's own address
  (and `true` trusts a forged header). Replaced by trusted ranges plus nginx overwriting the
  header and the backend port unpublished.
- **2026-12-10. A test built on a wrong assumption, and a red commit.** Claude wrote a test for
  the unique-index race path in `reserve()`; under mutation it still passed, which exposed
  that the path was never reached. Claude also chained `git commit` after a test run with
  `&&`, but the run was piped through `grep`, whose exit code is not the tests' — so a failing
  test was committed. Fixed in the next commit (the test now checks the real behaviour and
  waits on `pg_stat_activity` instead of a fixed sleep); commits are now made only when the
  output says all tests passed.
- **2026-12-10. Two clocks in the browser.** The API client measured round trips with
  `Date.now()` while the server-clock module used its own replaceable clock, so the offset
  could be computed from two sources. Found by a frontend test; one `localNow()` now.
- **2026-12-10. Off-by-one at a millisecond boundary.** "Re-fetch what was loaded before the
  stream connected" used `<`, so data loaded in the same millisecond as `hello` was not
  re-fetched. Showed up only in Docker (faster); fixed with `<=`.
- **2026-12-10. Test isolation, once more.** Frontend connection tests shared one visibility
  listener set and did not stop their connections; a later test saw earlier connections
  reopen. Every test now stops what it started.
- **2026-12-10. "The last live value is always freshest" (found by the user's review).** A list
  re-fetched after an expired hold (not yet swept) already shows more free units, but the card
  kept an older SSE value until the next event. Readings now carry their server time and the
  newer one is shown; two mutation checks.
- **2026-12-10. A coin used as a game icon (user's design review).** The placeholder home page put
  the game's coin next to its name. Replaced by the game logo.
- **2026-12-10. An unnecessary re-render on every filter change.** The "Log in to reserve" link
  called `useLocation()` inside the reserve control, so every URL change re-rendered every live
  card. Found by the new re-render test (one card render too many); the link is now its own
  tiny component, the only part that depends on the URL.
- **2026-12-10. Two weak tests found by mutation.** (1) The "no junk suggestions" test had no
  name sharing letters with its nonsense query, so even a near-zero similarity threshold
  passed; a name with an "X" now makes it depend on the threshold. (2) "Did-you-mean results
  are not highlighted" could not fail: such results contain no exact occurrence by
  definition. The redundant condition was dropped and the real one (do not mark results kept
  from the previous search) got its own test.
- **2026-12-10. Logged-in header overflowed on a 375 px screen** (418 px wide, Log out cut off).
  Claude's earlier narrow-screen check was done logged out only. Fixed and re-checked on
  every page while logged in.
- **2026-12-10. The header overflowed again, now for the admin** (422 px at 375, Log out cut
  off): the third link was added without re-checking narrow screens first; found by the
  browser check. Log out is an icon below `sm` (text kept for screen readers) with tighter
  spacing; re-measured: the button ends exactly at the content edge.
- **2026-12-10. Two admin-form defects found by Claude's own tests.** (1) Every image choice had
  its name read twice ("BMW M3 E46 BMW M3 E46"), because the image's `alt` repeated the
  caption; the image is now decorative (`alt=""`). (2) A server error for a field the
  current category hides (an image on a coin pack) was silently dropped; such messages now
  show as a form-level alert. Both covered by tests and mutation checks.
- **2026-12-10. DECISIONS described the reserve as one CTE statement.** The code has always
  been two statements (`takeUnits`, then the insert) in one transaction. Same guarantee, but
  the document did not match the code. Found while adding the per-player limit; corrected.
- **2026-12-10. `npx prettier` on a project without Prettier.** It ran a copy from the npx cache
  outside the repo, not a project dependency, and reformatted HomePage in a foreign style
  (double quotes, 80 columns). Caught in the diff before committing; the file was rewritten
  in the project style. Rule: use only the project's own tools.
- **2026-12-10. A test file committed with a lint error** (unused import): Claude ran the tests
  but not lint before that commit. Fixed in the next commit; lint now runs before every commit.
- **2026-12-10. A card's pay error hidden from sighted players** (`sr-only` as a quick fit for the
  fixed-height card). Caught before committing; the error now shows under the button.
- **2026-12-10. Two narrow-layout issues, found in the browser check:** "Your reservation: 2"
  wrapped on four narrow shelf columns (shelves are four-up only from `xl` now), and an admin
  holding a reservation pushed Log out 14 px into the header padding at 375 px (below `sm`
  the "Drops" link is left to the logo, which goes to the same page).
- **2026-12-10. Untrue texts after a late payment (final independent review).** The reservation
  page decided by the reservation status alone, so a late payment that confirmed an order
  (units still free) was shown as "expired, units went back"; and the refund text named only
  one of the two causes of `refund_required` (resold, or over the per-player limit, which
  Claude added later without updating the text). The view now carries its order; one wording
  covers both causes. Tests and four mutation checks.
- **2026-12-10. Dates in the browser's language** ("10 дек. 2026 г."): four formatters passed no
  locale. One English formatter module now, and a lint rule against any other.
- **2026-12-10. The AI workflow section overstated Vlad's role** ("reviewed every step"); he read
  every report, tested, asked and decided merges, while the line-by-line review was the
  separate session's. Corrected, along with who ran (Claude Code) and who checked (the review
  session) the hang audit.

