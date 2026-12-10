# DropVault Lite

A small store for limited in-game offer drops: fixed stock per offer, timed openings,
short reservations, and purchases confirmed only by a payment provider webhook.

> Work in progress. The full README (all run steps, test logins, what was cut) is
> written in the final docs step.

## Run

```bash
docker compose up --build
```

The database is migrated and seeded on first start. Drop opening times are relative to
the moment of seeding, so a fresh demo needs a fresh database:

```bash
docker compose down -v
```

## Test logins

| Username | Password |
| --- | --- |
| `alice` | `alice-pass` |
| `bob` | `bob-pass` |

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
