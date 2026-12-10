import pg from 'pg';

export type Db = pg.Pool;

/*
 * Every way a database call could wait forever is bounded here:
 *
 *  - waiting for a free connection         -> connectionTimeoutMs (also bounds connecting)
 *  - a slow statement or a row-lock wait   -> statement_timeout (server side; it also
 *                                             cancels a statement waiting for a lock)
 *  - the server stops answering (network   -> query_timeout (client side). statement_timeout
 *    partition, host gone, no TCP reset)      cannot help when the server is unreachable,
 *                                             so the client gives up on its own.
 *  - a dead peer on an idle connection     -> TCP keepalive, so the OS notices it
 *  - a transaction left open by a bug      -> idle_in_transaction_session_timeout: the server
 *    (holding row locks)                      ends the session and releases its locks.
 */

export interface PoolOptions {
  /** Max open connections. Each connection costs memory on the Postgres side. */
  max: number;
  /** Fail fast when no connection frees up in time, instead of queueing forever. */
  connectionTimeoutMs: number;
  /** Server-side cap on a single statement, so a runaway query cannot pin a connection. */
  statementTimeoutMs: number;
  /** Client-side cap on waiting for a reply; must be above statementTimeoutMs. */
  queryTimeoutMs: number;
  /** Server ends a session that sits inside an open transaction doing nothing this long. */
  idleInTransactionTimeoutMs: number;
}

export const DEFAULT_POOL_OPTIONS: PoolOptions = {
  max: 10,
  connectionTimeoutMs: 5_000,
  statementTimeoutMs: 10_000,
  queryTimeoutMs: 15_000,
  idleInTransactionTimeoutMs: 15_000,
};

export function createPool(databaseUrl: string, options: PoolOptions = DEFAULT_POOL_OPTIONS): Db {
  if (options.queryTimeoutMs <= options.statementTimeoutMs) {
    // Otherwise the client would abandon queries the server is still allowed to finish.
    throw new Error('queryTimeoutMs must be greater than statementTimeoutMs');
  }
  const pool = new pg.Pool({
    connectionString: databaseUrl,
    max: options.max,
    connectionTimeoutMillis: options.connectionTimeoutMs,
    idleTimeoutMillis: 30_000,
    statement_timeout: options.statementTimeoutMs,
    query_timeout: options.queryTimeoutMs,
    idle_in_transaction_session_timeout: options.idleInTransactionTimeoutMs,
    keepAlive: true,
    keepAliveInitialDelayMillis: 10_000,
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
