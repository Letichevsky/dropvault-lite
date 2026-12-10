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
- **2026-12-10. One backend image for running and testing.** The image keeps dev
  dependencies so `docker compose run --rm -e NODE_ENV=test backend npm test` works without
  Node on the host.
- **2026-12-10. Commit cadence changed.** From `feat/db-schema` on, Claude commits on the
  feature branch as it goes; merging into `main` and pushing still need an explicit command.
  `CLAUDE.md` updated accordingly.

## Problems and solutions

- **2026-12-10. TypeScript 7 vs typescript-eslint.** The latest TypeScript is 7.0.2, but
  `typescript-eslint` 8.75 supports `typescript >=4.8.4 <6.1.0`. Pinned `typescript@~6.0.3`
  so linting works. Checked via the peer dependency range before installing.

## AI mistakes caught

_None yet._
