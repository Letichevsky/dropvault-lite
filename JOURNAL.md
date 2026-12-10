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

## Problems and solutions

_None yet._

## AI mistakes caught

_None yet._
