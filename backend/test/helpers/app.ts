import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/app.js';
import type { Clock } from '../../src/clock.js';
import { loadConfig } from '../../src/config.js';
import type { Db } from '../../src/db/pool.js';

export interface LogLine {
  level: number;
  msg: string;
  [key: string]: unknown;
}

/** App wired to the test DB and clock; every log line is captured for assertions. */
export function buildTestApp(db: Db, clock: Clock): { app: FastifyInstance; logs: LogLine[] } {
  const logs: LogLine[] = [];
  const app = buildApp({
    config: loadConfig({ DATABASE_URL: 'postgres://unused' }),
    clock,
    db,
    logger: { level: 'info', stream: { write: (line: string) => logs.push(JSON.parse(line) as LogLine) } },
  });
  return { app, logs };
}

export const WARN = 40;
