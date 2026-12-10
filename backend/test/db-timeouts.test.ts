/**
 * Nothing in the database layer may wait forever (fix/timeouts).
 *
 * These are infrastructure timeouts measured by Postgres and the pg client in real time,
 * so a few tests wait a few hundred milliseconds for real. Business time is still never
 * read from the system clock.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeClock } from '../src/clock.js';
import { createPool, DEFAULT_POOL_OPTIONS, type Db } from '../src/db/pool.js';
import { createTestDb, testDatabaseUrl } from './helpers/db.js';
import { startFreezableProxy } from './helpers/freezable-proxy.js';
import { createGame } from './helpers/fixtures.js';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('database timeouts', () => {
  let setupDb: Db;

  beforeAll(async () => {
    setupDb = await createTestDb(new FakeClock(new Date('2026-12-10T12:00:00Z')));
    await createGame(setupDb);
  });

  afterAll(async () => {
    await setupDb.end();
  });

  it('every connection gets the server-side limits and TCP keepalive', async () => {
    const db = createPool(testDatabaseUrl());
    try {
      const { rows } = await db.query<{ st: string; it: string }>(
        `SELECT current_setting('statement_timeout') AS st,
                current_setting('idle_in_transaction_session_timeout') AS it`,
      );
      expect(rows[0]).toEqual({ st: '10s', it: '15s' });
      expect((db as unknown as { options: { keepAlive: boolean } }).options.keepAlive).toBe(true);
    } finally {
      await db.end();
    }
  });

  it('refuses a client timeout that is not above the statement timeout', () => {
    expect(() => createPool(testDatabaseUrl(), { ...DEFAULT_POOL_OPTIONS, queryTimeoutMs: 10_000 })).toThrow(
      /queryTimeoutMs/,
    );
  });

  it('a transaction left open releases its row locks after idle_in_transaction_session_timeout', async () => {
    const db = createPool(testDatabaseUrl(), {
      ...DEFAULT_POOL_OPTIONS,
      idleInTransactionTimeoutMs: 300,
    });
    const stuck = await db.connect();
    stuck.on('error', () => undefined); // the server will terminate this session
    try {
      await stuck.query('BEGIN');
      await stuck.query(`SELECT 1 FROM games WHERE id = 'test-game' FOR UPDATE`);

      // While the session holds the lock, NOWAIT on another connection fails at once...
      await expect(setupDb.query(`SELECT 1 FROM games WHERE id = 'test-game' FOR UPDATE NOWAIT`)).rejects.toThrow(
        /could not obtain lock/,
      );

      // ...and once the server ends the idle transaction, the lock is free.
      await sleep(800);
      await expect(
        setupDb.query(`SELECT 1 FROM games WHERE id = 'test-game' FOR UPDATE NOWAIT`),
      ).resolves.toBeDefined();
      await expect(stuck.query('SELECT 1')).rejects.toThrow();
    } finally {
      stuck.release(true);
      await db.end();
    }
  });

  it('a server that stops answering fails the query after query_timeout instead of hanging', async () => {
    const target = new URL(testDatabaseUrl());
    const proxy = await startFreezableProxy({ host: target.hostname, port: Number(target.port || 5432) });
    const viaProxy = new URL(target);
    viaProxy.hostname = '127.0.0.1';
    viaProxy.port = String(proxy.port);
    const db = createPool(viaProxy.toString(), {
      ...DEFAULT_POOL_OPTIONS,
      statementTimeoutMs: 300,
      queryTimeoutMs: 500,
    });
    try {
      await expect(db.query('SELECT 1')).resolves.toBeDefined(); // the path works
      proxy.freeze(); // now nothing gets through, and no TCP reset either

      const started = performance.now();
      await expect(db.query('SELECT 1')).rejects.toThrow(/timeout/i);
      expect(performance.now() - started).toBeLessThan(3_000);
    } finally {
      await proxy.close();
      await db.end();
    }
  });
});
