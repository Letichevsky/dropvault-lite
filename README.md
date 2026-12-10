# DropVault Lite

A small store for limited in-game offer drops: fixed stock per offer, timed openings,
short reservations, and purchases confirmed only by a payment provider webhook.

> Work in progress. The full README (all run steps, test logins, what was cut) is
> written in the final docs step.

## Run

```bash
docker compose up --build
```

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
   not oversell: the return page says "Paid, but the drop sold out", and My purchases lists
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

Runs the backend suite (including the required tests) and then the provider suite. Each
suite has a hard time limit (`SUITE_TIMEOUT_SECONDS`, default 300), so the command always
ends with a pass or a fail.
