# syntax=docker/dockerfile:1
# One image that runs every test suite: docker compose run --rm --build tests

FROM node:24-alpine
WORKDIR /repo

COPY backend/package.json backend/package-lock.json backend/
COPY provider/package.json provider/package-lock.json provider/
RUN --mount=type=cache,target=/root/.npm npm ci --prefix backend && npm ci --prefix provider

COPY backend backend
COPY provider provider
COPY scripts/run-tests.sh scripts/run-tests.sh

ENV NODE_ENV=test
# Backend first (includes the required tests), then the mock provider. Stops at the first
# failure; each suite has a hard time limit (SUITE_TIMEOUT_SECONDS, default 300).
CMD ["sh", "scripts/run-tests.sh"]
