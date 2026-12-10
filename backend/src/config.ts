import { z } from 'zod';
import type { PoolOptions } from './db/pool.js';

const envSchema = z.object({
  HOST: z.string().default('0.0.0.0'),
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  // Reservation window from the brief: configurable, default 5 minutes.
  RESERVATION_TTL_MINUTES: z.coerce.number().int().min(1).max(60).default(5),
  // How often expired reservations are released in the background. Correctness does not
  // depend on it (reserve expires lazily); it only bounds how stale displayed stock is.
  SWEEPER_INTERVAL_MS: z.coerce.number().int().min(100).default(5_000),
  // Origin that serves static images. Empty: same origin (the frontend serves them).
  // Must be an absolute http(s) URL without a trailing slash, e.g. https://cdn.example.com
  ASSETS_BASE_URL: z
    .string()
    .default('')
    .refine((v) => v === '' || /^https?:\/\/[^\s/?#]+(\/[^\s?#]*[^\s/?#])?$/.test(v), {
      message: 'must be empty or an absolute http(s) URL without a trailing slash',
    }),
  DB_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),
  DB_CONNECTION_TIMEOUT_MS: z.coerce.number().int().min(100).default(5_000),
  DB_STATEMENT_TIMEOUT_MS: z.coerce.number().int().min(100).default(10_000),
});

export interface Config {
  host: string;
  port: number;
  databaseUrl: string;
  reservationTtlMinutes: number;
  sweeperIntervalMs: number;
  assetsBaseUrl: string;
  dbPool: PoolOptions;
}

/** Parses and validates configuration. Fails fast with a readable error. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid configuration: ${details}`);
  }
  const e = parsed.data;
  return {
    host: e.HOST,
    port: e.PORT,
    databaseUrl: e.DATABASE_URL,
    reservationTtlMinutes: e.RESERVATION_TTL_MINUTES,
    sweeperIntervalMs: e.SWEEPER_INTERVAL_MS,
    assetsBaseUrl: e.ASSETS_BASE_URL,
    dbPool: {
      max: e.DB_POOL_MAX,
      connectionTimeoutMs: e.DB_CONNECTION_TIMEOUT_MS,
      statementTimeoutMs: e.DB_STATEMENT_TIMEOUT_MS,
    },
  };
}
