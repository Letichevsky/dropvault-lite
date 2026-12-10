import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/app.js';
import type { Clock } from '../../src/clock.js';
import { loadConfig } from '../../src/config.js';
import type { Db } from '../../src/db/pool.js';
import { TEST_PAYMENT_SECRET } from './webhook.js';

export interface LogLine {
  level: number;
  msg: string;
  [key: string]: unknown;
}

/** App wired to the test DB and clock; every log line is captured for assertions. */
export function buildTestApp(
  db: Db,
  clock: Clock,
  env: Record<string, string> = {},
): { app: FastifyInstance; logs: LogLine[] } {
  const logs: LogLine[] = [];
  const app = buildApp({
    config: loadConfig({ DATABASE_URL: 'postgres://unused', PAYMENT_PROVIDER_SECRET: TEST_PAYMENT_SECRET, ...env }),
    clock,
    db,
    logger: { level: 'info', stream: { write: (line: string) => logs.push(JSON.parse(line) as LogLine) } },
  });
  return { app, logs };
}

export const WARN = 40;

export const APP_ORIGIN = 'http://localhost:8080';

/** Cookie header for a session token. */
export const sessionCookie = (token: string) => ({ cookie: `dv_session=${token}` });
