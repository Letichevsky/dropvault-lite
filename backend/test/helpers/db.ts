import type { Clock } from '../../src/clock.js';
import { migrate } from '../../src/db/migrate.js';
import { createPool, type Db } from '../../src/db/pool.js';

export function testDatabaseUrl(): string {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) {
    // Fail loudly: DB tests must never be skipped silently.
    throw new Error(
      'TEST_DATABASE_URL is not set. Run tests via: docker compose run --rm --build backend npm test',
    );
  }
  return url;
}

/** Fresh pool on an empty, fully migrated test database. */
export async function createTestDb(clock: Clock): Promise<Db> {
  const db = createPool(testDatabaseUrl());
  await db.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(db, clock);
  return db;
}
