import pg from 'pg';

export type Db = pg.Pool;

export interface PoolOptions {
  /** Max open connections. Each connection costs memory on the Postgres side. */
  max: number;
  /** Fail fast when no connection frees up in time, instead of queueing forever. */
  connectionTimeoutMs: number;
  /** Server-side cap on a single statement, so a runaway query cannot pin a connection. */
  statementTimeoutMs: number;
}

export const DEFAULT_POOL_OPTIONS: PoolOptions = {
  max: 10,
  connectionTimeoutMs: 5_000,
  statementTimeoutMs: 10_000,
};

export function createPool(databaseUrl: string, options: PoolOptions = DEFAULT_POOL_OPTIONS): Db {
  const pool = new pg.Pool({
    connectionString: databaseUrl,
    max: options.max,
    connectionTimeoutMillis: options.connectionTimeoutMs,
    idleTimeoutMillis: 30_000,
    statement_timeout: options.statementTimeoutMs,
    application_name: 'dropvault-backend',
  });
  // An idle client can error (e.g. Postgres restarted). Without a listener pg re-emits it
  // as an unhandled 'error' event and the whole process crashes. The broken client is
  // already removed from the pool; the next query opens a fresh connection.
  pool.on('error', (err) => {
    console.error('Idle Postgres client error', err);
  });
  return pool;
}
