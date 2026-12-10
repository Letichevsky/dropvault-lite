import type { PoolClient } from 'pg';
import type { Db } from './pool.js';

export type Tx = PoolClient;

/**
 * Runs fn inside BEGIN/COMMIT on one pooled connection; rolls back on any error.
 * If ROLLBACK itself fails the connection is in an unknown state, so it is destroyed
 * instead of being returned to the pool.
 */
export async function withTransaction<T>(db: Db, fn: (tx: Tx) => Promise<T>): Promise<T> {
  const client = await db.connect();
  let broken = false;
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      broken = true;
    }
    throw err;
  } finally {
    client.release(broken);
  }
}
