import { readdir, readFile } from 'node:fs/promises';
import type { Clock } from '../clock.js';
import type { Db } from './pool.js';

// Resolves to backend/migrations both from src/db (tsx, vitest) and dist/db (build).
const MIGRATIONS_DIR = new URL('../../migrations/', import.meta.url);

// Arbitrary constant key for pg_advisory_lock: only one process migrates at a time
// (e.g. the server and a test run starting together).
const MIGRATION_LOCK_KEY = 4_242_001;

/**
 * Minimal forward-only migration runner.
 * Applies every migrations/*.sql file not yet recorded in schema_migrations,
 * in file-name order, each in its own transaction. Returns the names applied.
 */
export async function migrate(db: Db, clock: Clock): Promise<string[]> {
  const client = await db.connect();
  const applied: string[] = [];
  try {
    await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK_KEY]);
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        name       text PRIMARY KEY,
        applied_at timestamptz NOT NULL
      )`);
    const done = new Set(
      (await client.query<{ name: string }>('SELECT name FROM schema_migrations')).rows.map((r) => r.name),
    );
    const files = (await readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith('.sql')).sort();

    for (const file of files) {
      if (done.has(file)) continue;
      const sql = await readFile(new URL(file, MIGRATIONS_DIR), 'utf8');
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (name, applied_at) VALUES ($1, $2)', [
          file,
          clock.now(),
        ]);
        await client.query('COMMIT');
        applied.push(file);
      } catch (err) {
        await client.query('ROLLBACK');
        throw new Error(`Migration ${file} failed: ${(err as Error).message}`, { cause: err });
      }
    }
    return applied;
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK_KEY]).catch(() => undefined);
    client.release();
  }
}
