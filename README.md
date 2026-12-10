# DropVault Lite

A small store for limited in-game offer drops: fixed stock per offer, timed openings,
short reservations, and purchases confirmed only by a payment provider webhook.

Two made-up racing games sell cars (skins), car line-ups (bundles) and coin packs. Players
log in, browse and search the drops, reserve 1-3 units for 5 minutes, pay on a mock payment
page, and see their purchases. Stock never oversells under parallel requests; see
[DECISIONS.md](DECISIONS.md).

## Run

Needs Docker with Compose v2, and ports 8080 and 4000 free. Nothing else: no keys, no cloud,
seed data is loaded on the first start.

```bash
git clone https://github.com/Letichevsky/dropvault-lite.git
cd dropvault-lite
docker compose up --build
```

Measured from a clean clone: the build takes about 15 s and the store answers about 4 s after
the containers start, on a machine that already had the base images and npm packages cached.
A first build on a new machine also downloads those, which usually takes a few minutes.

Open the store at **http://localhost:8080**. nginx serves the app and proxies `/api` to the
backend, which is not published on the host. The mock payment provider's pay page is on
http://localhost:4000.

The database is migrated and seeded on first start. Drop opening times are relative to
the moment of seeding, so a fresh demo needs a fresh database:

```bash
docker compose down -v
```

### Demo tips

- The home page is a storefront: the two games, "Live now" (the freshest open drops),
  "Opening soon" (the nearest, with countdowns), then All drops. "Live now" shows only
  drops that can still be bought; the full list keeps sold-out ones.
- A reservation shows up on its card ("Your reservation: N", time left, Pay now), at the top
  of My purchases, and as a counter in the header. Each player can own at most 3 units of
  one drop: after buying 2, the card offers only 1 more.
- Some drops open 2-15 minutes after the first start, so one opens during a demo.
- For a demo of an expiring reservation, shorten the window (default 5 minutes):
  `RESERVATION_TTL_MINUTES=1 docker compose up --build`
- The pay page has a third button, "Pay (deliver webhook twice, demo)", which sends the same
  webhook twice: the store still creates one order.

#### Sold out, and a payment that arrives after a resale (`refund_required`)

Legends Garage has one rare car with a single unit, **Porsche 911 901**, live from the start.
Two players need separate sessions, so use two browser profiles or a normal and a private
window.

1. Start fresh with a 1-minute reservation window:
   `docker compose down -v`, then `RESERVATION_TTL_MINUTES=1 docker compose up --build`.
2. Window A: log in as `alice`, search "911 901", click **Reserve**, then **Pay now**. On the
   MockPay page, do not click anything yet.
3. Wait about a minute: Alice's reservation expires (the reservation page says so) and the
   unit goes back to stock; the card shows "1 of 1 left" again.
4. Window B: log in as `bob`, search "911 901", click **Reserve**. Everyone now sees
   **Sold out** on that card.
5. Back in window A, on the still-open MockPay page, click **Pay (succeed)**. The payment
   arrives after Alice's reservation ended and the unit is already Bob's, so the store does
   not oversell: the return page says "Paid, but no units for this payment", and My purchases lists
   the order as **Refund required**. Bob's reservation is untouched.

## Test logins

| Username | Password |
| --- | --- |
| `alice` | `alice-pass` |
| `bob` | `bob-pass` |
| `admin` | `admin-pass` (admin page) |

## Admin page

Log in as `admin` and open **Admin** in the header (`/admin`). It is deliberately minimal:

- **Create a drop:** game, name, category, price, stock, opening time, an image picked from
  that game's existing art (no uploads), and coins (required for a coin pack, optional bonus
  for a bundle, none for a car; the same rules as the database constraints). The new drop
  appears for players at once, without a reload.
- **All orders** of all players, newest first, with **Refund required** highlighted and a
  filter for those.

No editing or deleting. The role is checked on the server for every admin request (401 when
logged out, 403 for a player); login throttling and the CSRF check apply as everywhere.
The admin account is created by the seed, so a database from before it existed needs
`docker compose down -v` once.

## API at a glance

| Endpoint | Purpose |
| --- | --- |
| `GET /api/offers` | Offer list: `q`, `game`, `category`, `opensFrom`, `opensTo`, `live` or `upcoming`, `inStock`, `limit`, `cursor` |
| `GET /api/games` | Games for the filter |
| `GET /api/events` | Live updates (SSE): free stock for everyone, payment status for the logged-in player |
| `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me` | Session |
| `POST /api/offers/:id/reservations` | Reserve 1-3 units; at most 3 units of one drop per player in total (`409 LIMIT_REACHED` with `remaining`) |
| `GET /api/me/reservations` | My active reservations, and units I own per drop (for the limit) |
| `POST /api/reservations/:id/checkout` | Get the signed pay link |
| `GET /api/payments/:id` | Payment status (set only by the webhook) |
| `GET /api/me/purchases` | My purchases |
| `GET /api/admin/images`, `POST /api/admin/offers`, `GET /api/admin/orders` | Admin only: images per game, create a drop, all orders (`status`, `limit`, `cursor`) |

Live updates use one SSE connection per browser tab. Over plain HTTP/1.1 a browser allows
about 6 connections per origin, so with many tabs of the store open, further requests from
that browser wait for a free connection. HTTP/2 multiplexes everything over one connection
and removes the limit, but browsers only use HTTP/2 over HTTPS; this local setup runs plain
HTTP, so it is not enabled here. In production the store would be served over HTTPS with
HTTP/2.

## Images

Offer images and game covers are static files in `frontend/public/images`. In production
they would live in object storage (S3, R2) behind a CDN; switching is only a matter of
setting `ASSETS_BASE_URL` to the CDN origin.

## Mock payment provider

`provider/` simulates a payment provider: a signed pay page, then a signed webhook to the
store with retries. Deliveries in flight live in memory and get a short shutdown deadline;
a real provider would keep them in a durable queue and resume them after a restart.

## Tests

```bash
docker compose run --rm --build tests
```

Runs the backend, provider and frontend suites in Docker, against a separate test database
(the store's data is not touched). Each suite has a hard time limit (`SUITE_TIMEOUT_SECONDS`,
default 300), so the command always ends with a pass or a fail.

The two tests the brief requires are in `backend/test/required/`:

- `no-oversell.test.ts` (and `no-oversell-http.test.ts` through the HTTP API): 200 parallel
  reserves on an offer with 20 units give exactly 20 successes.
- `expiry.test.ts` and `duplicate-webhook.test.ts`: with a controlled clock an unpaid
  reservation expires and its units come back; the same webhook delivered twice creates one
  order.

A successful webhook that arrives after the reservation expired and the units were resold
(`refund_required`, stock untouched) is tested in `backend/test/webhook.test.ts`.

## What was cut

- **QR receipt** (optional in the brief): a library and a receipt page with little to test;
  the time went into the core and its tests.
- **Real payments**: out of scope in the brief, and they need keys and an external service.
  The mock provider behaves like a real one where it matters: signed pay links, signed
  webhooks with retries, duplicates.
- **Deployment**: the brief asks for a local run only. Everything runs in Docker Compose.
- **Editing and deleting in the admin page**: changing the price or stock of a live drop that
  has reservations and paid orders needs its own rules (held units, refunds, audit). The
  brief asks only for creating a drop and listing orders.
- **Image uploads**: storage, file type and size checks and serving untrusted files are a
  feature of their own. The admin picks from the art the project already has.
- **A player wallet**: the brief has no balance; money goes through the payment provider. A
  wallet would be a ledger with its own consistency rules.
- **HTTP/2 locally**: browsers use HTTP/2 only over HTTPS, which would need local
  certificates. The SSE connection limit this causes is described above.
- **CI and browser end-to-end tests**: the tests run with one Docker command; the UI is
  covered by component tests and was checked by hand in the browser.

## Beyond the brief

What was built on top of the brief, and why. It is more than a 2-4 hour task needs; the
working rule was production quality at this small scale, and everything extra is tested.

- **Optional items from the brief:** live stock (Server-Sent Events fed by Postgres
  `LISTEN/NOTIFY`), the per-player limit (3 units of one drop), webhook signatures, the
  admin page, and the caching note (DECISIONS 5). Not done: the QR receipt.
- **Payment security:** signed pay links, the charged amount checked against the stored one,
  a late payment for resold units marked `refund_required` instead of overselling.
- **Robustness:** timeouts on database queries, connections and transactions and on incoming
  requests (from a hang audit), graceful shutdown, live streams
  bound to the login session, login throttling, CSRF checks, a strict Content Security
  Policy in nginx, the backend not published on the host.
- **Store experience:** typo-tolerant search ("did you mean"), a storefront home page, my
  active reservations on My purchases, on the cards and in the header.
- **Verification:** mutation checks (the code was broken on purpose to prove each test
  fails), frontend tests, and a seeded one-unit car so the `refund_required` case can be
  shown live without touching the database.
- **Assets:** the car images and studio backdrops come from an art pack I already had; the
  two coins and two logos were generated for this task and used as-is, about 15-20 minutes.

## Project documents

- [DECISIONS.md](DECISIONS.md): the three decisions from the brief, live updates, caching,
  and the AI workflow.
- [AI_LOG.md](AI_LOG.md): every prompt given to Claude Code, word for word.
- [JOURNAL.md](JOURNAL.md): decisions, problems and caught mistakes, as they happened.
- [REVIEW_LOG.md](REVIEW_LOG.md): findings of the independent review and their fixes.
- [AI_REVIEW_SESSION.md](AI_REVIEW_SESSION.md): an excerpt of the second Claude session
  (translation and review).
- [CLAUDE.md](CLAUDE.md): the rules Claude Code worked by.
