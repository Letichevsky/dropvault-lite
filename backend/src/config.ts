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
  // Public origin of the store (frontend). Used for the CSRF origin check and as the
  // provider's return URL after payment.
  APP_ORIGIN: z.url().default('http://localhost:8080'),
  // Public URL of the payment provider's pay page, as the browser sees it.
  PROVIDER_PUBLIC_URL: z.url().default('http://localhost:4000'),
  // Shared secret with the payment provider: signs pay links and authenticates webhooks.
  // Required, no default: the app must not start with webhooks unauthenticated.
  PAYMENT_PROVIDER_SECRET: z.string().min(32, 'must be at least 32 characters'),
  // Webhooks signed longer ago (or further ahead) than this are refused as replays.
  WEBHOOK_TOLERANCE_SECONDS: z.coerce.number().int().min(10).max(3600).default(300),
  // How long a signed pay link stays valid at the provider.
  PAY_LINK_TTL_MINUTES: z.coerce.number().int().min(1).max(24 * 60).default(60),
  SESSION_TTL_HOURS: z.coerce.number().int().min(1).max(24 * 30).default(12),
  // Secure cookies need HTTPS. Local Docker runs plain HTTP, so it is off by default;
  // in production it must be on.
  COOKIE_SECURE: z.enum(['true', 'false']).default('false'),
  LOGIN_MAX_FAILURES_PER_USERNAME: z.coerce.number().int().min(1).default(5),
  LOGIN_MAX_FAILURES_PER_IP: z.coerce.number().int().min(1).default(20),
  LOGIN_WINDOW_MINUTES: z.coerce.number().int().min(1).default(15),
  // Fastify trustProxy: which proxy addresses may set X-Forwarded-For, so the real client IP
  // is used for rate limits. Empty = trust none. In Docker: "uniquelocal" (private ranges),
  // which is safe only together with two guarantees from docker-compose: nginx overwrites
  // X-Forwarded-For with the address it saw (so the chain has exactly one, proxy-set value),
  // and the backend port is not published (only our own containers can reach it directly).
  // A hop count does not do this in Fastify: trustProxy 1 yields the proxy's own address
  // (verified), and true would trust a client-forged header.
  TRUST_PROXY: z.string().default(''),
  // Max time to receive a whole request (headers + body) from a client. Stops a client that
  // sends its body very slowly (slowloris) from holding a connection forever. It does not
  // limit how long a response may stream (SSE).
  HTTP_REQUEST_TIMEOUT_MS: z.coerce.number().int().min(100).default(30_000),
  // Hard limit for graceful shutdown; must stay below the container stop grace period (10 s).
  SHUTDOWN_DEADLINE_MS: z.coerce.number().int().min(100).default(8_000),
  // Live updates (SSE).
  SSE_HEARTBEAT_MS: z.coerce.number().int().min(50).default(15_000),
  SSE_MAX_CONNECTIONS: z.coerce.number().int().min(1).default(1_000),
  SSE_MAX_CONNECTIONS_PER_IP: z.coerce.number().int().min(1).default(20),
  SSE_MAX_LIFETIME_MS: z.coerce.number().int().min(100).default(15 * 60_000),
  SSE_COALESCE_MS: z.coerce.number().int().min(0).default(200),
  DB_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),
  DB_CONNECTION_TIMEOUT_MS: z.coerce.number().int().min(100).default(5_000),
  DB_STATEMENT_TIMEOUT_MS: z.coerce.number().int().min(100).default(10_000),
  DB_QUERY_TIMEOUT_MS: z.coerce.number().int().min(100).default(15_000),
  DB_IDLE_IN_TRANSACTION_TIMEOUT_MS: z.coerce.number().int().min(100).default(15_000),
});

export interface Config {
  host: string;
  port: number;
  databaseUrl: string;
  reservationTtlMinutes: number;
  sweeperIntervalMs: number;
  assetsBaseUrl: string;
  appOrigin: string;
  providerPublicUrl: string;
  paymentProviderSecret: string;
  webhookToleranceSeconds: number;
  payLinkTtlMinutes: number;
  sessionTtlHours: number;
  cookieSecure: boolean;
  loginThrottle: { maxPerUsername: number; maxPerIp: number; windowMinutes: number };
  trustProxy: string | false;
  httpRequestTimeoutMs: number;
  shutdownDeadlineMs: number;
  sse: {
    heartbeatMs: number;
    maxConnections: number;
    maxConnectionsPerIp: number;
    maxLifetimeMs: number;
    coalesceMs: number;
  };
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
    appOrigin: new URL(e.APP_ORIGIN).origin,
    providerPublicUrl: e.PROVIDER_PUBLIC_URL.replace(/\/+$/, ''),
    paymentProviderSecret: e.PAYMENT_PROVIDER_SECRET,
    webhookToleranceSeconds: e.WEBHOOK_TOLERANCE_SECONDS,
    payLinkTtlMinutes: e.PAY_LINK_TTL_MINUTES,
    sessionTtlHours: e.SESSION_TTL_HOURS,
    cookieSecure: e.COOKIE_SECURE === 'true',
    loginThrottle: {
      maxPerUsername: e.LOGIN_MAX_FAILURES_PER_USERNAME,
      maxPerIp: e.LOGIN_MAX_FAILURES_PER_IP,
      windowMinutes: e.LOGIN_WINDOW_MINUTES,
    },
    trustProxy: e.TRUST_PROXY === '' ? false : e.TRUST_PROXY,
    httpRequestTimeoutMs: e.HTTP_REQUEST_TIMEOUT_MS,
    shutdownDeadlineMs: e.SHUTDOWN_DEADLINE_MS,
    sse: {
      heartbeatMs: e.SSE_HEARTBEAT_MS,
      maxConnections: e.SSE_MAX_CONNECTIONS,
      maxConnectionsPerIp: e.SSE_MAX_CONNECTIONS_PER_IP,
      maxLifetimeMs: e.SSE_MAX_LIFETIME_MS,
      coalesceMs: e.SSE_COALESCE_MS,
    },
    dbPool: {
      max: e.DB_POOL_MAX,
      connectionTimeoutMs: e.DB_CONNECTION_TIMEOUT_MS,
      statementTimeoutMs: e.DB_STATEMENT_TIMEOUT_MS,
      queryTimeoutMs: e.DB_QUERY_TIMEOUT_MS,
      idleInTransactionTimeoutMs: e.DB_IDLE_IN_TRANSACTION_TIMEOUT_MS,
    },
  };
}
