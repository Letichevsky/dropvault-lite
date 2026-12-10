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

## Tests

```bash
docker compose run --rm --build backend-test
```
