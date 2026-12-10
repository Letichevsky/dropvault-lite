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

- Some drops open 2-15 minutes after the first start, so one opens during a demo.
- For a demo of an expiring reservation, shorten the window (default 5 minutes):
  `RESERVATION_TTL_MINUTES=1 docker compose up --build`
- The pay page has a third button, "Pay (deliver webhook twice, demo)", which sends the same
  webhook twice: the store still creates one order.

## Test logins

| Username | Password |
| --- | --- |
| `alice` | `alice-pass` |
| `bob` | `bob-pass` |

## API at a glance

| Endpoint | Purpose |
| --- | --- |
| `GET /api/offers` | Offer list: `q`, `game`, `category`, `opensFrom`, `opensTo`, `live`, `limit`, `cursor` |
| `GET /api/games` | Games for the filter |
| `GET /api/events` | Live updates (SSE): free stock for everyone, payment status for the logged-in player |
| `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me` | Session |
| `POST /api/offers/:id/reservations` | Reserve 1-3 units |
| `POST /api/reservations/:id/checkout` | Get the signed pay link |
| `GET /api/payments/:id` | Payment status (set only by the webhook) |
| `GET /api/me/purchases` | My purchases |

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
