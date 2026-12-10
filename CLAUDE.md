# CLAUDE.md — DropVault Lite

Working rules for Claude Code in this repository. They always apply.

## Project

DropVault Lite: a small store for limited in-game offer drops (test task, full-stack).
A drop has a fixed number of units and opens at a set time. Players reserve 1–3 units
for a short window; a purchase is confirmed only by the mock payment provider's webhook.

Stack (fixed, do not change without approval):
- Frontend: React + TypeScript on Vite.
- Backend: Node.js + TypeScript.
- Database: PostgreSQL in Docker.
- No starter kits or admin templates. Libraries and a bare Vite scaffold are fine.

## Core invariants (the most important part — never break these)

1. Stock never goes below zero.
2. `sold + reserved` never exceeds `stock` for any offer, under any concurrency.
3. The payment webhook is idempotent: the same webhook delivered N times creates at most one order.
4. A purchase is confirmed only by the webhook, never by the browser redirect.
5. A drop cannot be reserved before it opens. A reservation cannot be extended or renewed.
6. A player can only see their own purchases (enforced on the server).
7. Every server-to-server endpoint is authenticated (the payment webhook: HMAC signature
   over raw body + timestamp). Knowing an id is never a credential.
8. Nothing that passes through the browser is trusted for money: amounts are fixed on the
   server, links are signed, and the provider's signed amount is checked before an order.

Any change touching inventory, reservations, expiry or webhooks must keep these
invariants and must be covered by tests.

## Engineering quality bar

- Build everything the way a large production project would: optimized for speed,
  hardware load (CPU, memory, DB connections, queries, round trips) and security.
- Check every decision for potential problems and threats as it is made — concurrency,
  failure and retry paths, abuse, data leaks — not after the fact.
- Use hardware resources efficiently: no wasted work, no unbounded queries, no N+1,
  no needless round trips or locks held longer than necessary.
- No hacks and no questionable temporary solutions. Only architecturally correct, robust
  solutions from the start; prefer established patterns over invented ones, and say which
  pattern is being used.
- Stay within the brief's scope: production quality, not production scale. No overengineering.

## Time

- All backend time comes from an injected `Clock`. Never call `Date.now()` / `new Date()`
  for business time in backend code, and never use `NOW()` / `CURRENT_TIMESTAMP` in SQL.
  Pass the clock's time into queries as a parameter.
- Tests use a controllable fake clock. No real waiting (`setTimeout`, `sleep`) in tests.

## Runtime and environment

- Everything runs locally with Docker Compose. No cloud, no external services
  (no Neon, Railway, AWS, etc.), no API keys or secrets the reviewer must provide.
- The system must start in 3 commands or fewer, with seed data loaded automatically.
- Tests must be runnable with one documented command against local Docker.

## Language

- All code, comments, commit messages and docs are in English.

## Git

- On a feature branch, commit as you go: small commits while the step is in progress.
- Never merge into `main` without an explicit instruction from the user. At the end of
  each step, stop and show the result before merging.
- Push feature branches to GitHub (`origin`) as work progresses, and push `main` right
  after every approved merge. Never force-push.
- Never commit directly to `main` (the initial docs commit was the only exception).
- Work on feature branches (`feat/...`, `fix/...`, `chore/...`, `docs/...`, `test/...`).
- Small, clear commits with conventional-style messages (`feat: ...`, `fix: ...`).
- Merge into `main` with `git merge --no-ff`. Never squash. Never rewrite pushed history.
- Workflow per step: branch → edit → verify (tests / lint / build) → commit → repeat →
  summarize the step → wait for the user's command to merge.

## Working with the user

- The user owns every line. Do not make large or structural changes without approval.
- When unsure, ask instead of guessing.
- Explain key decisions and their trade-offs — the user must defend them live.
- If you realize something you did earlier was wrong, say so directly and log it in
  `JOURNAL.md` under "AI mistakes caught".
- Report results honestly: if tests fail or a step was skipped, say so.

## Required project files — keep them up to date

- `AI_LOG.md`: every user prompt, word for word and in order, appended at the start of
  each turn before any other work. Never fix, translate, trim or rephrase a prompt.
- `JOURNAL.md`: key decisions, problems and how they were solved, and every case where
  Claude was wrong and it was caught.
- `DECISIONS.md`: the three required decisions (inventory and concurrency, reservation
  expiry, webhooks) — options considered, choice, trade-off — plus the AI workflow section.
  It must always match the code.
- `README.md`: what it is, how to run it (≤ 3 commands), how to run tests, test logins,
  what was cut.

## Commands

- Start everything: `docker compose up --build`
- All tests in Docker (backend incl. required tests + provider; backend uses the separate `dropvault_test` DB):
  `docker compose run --rm --build tests`
- One suite only: `docker compose run --rm --build tests npm --prefix backend test` (or `provider`)
- Each suite has a hard limit (`SUITE_TIMEOUT_SECONDS`, default 300) in `scripts/run-tests.sh`.
- Mutation checks: commit first, then mutate (restoring uses `git checkout`).
- Mock provider pay page: `http://localhost:4000/pay/<payment-id>?amount_cents=..&description=..&return_url=..`
- Reset all data (re-seed, re-create test DB): `docker compose down -v`
- Backend locally (from `backend/`): `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`
- The store: http://localhost:8080 (nginx; `/api` is proxied, the backend port is not published)
- Health check: `curl localhost:8080/api/health`
- Frontend locally (from `frontend/`): `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`
