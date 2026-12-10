/**
 * A client that sends its request too slowly gets 408 and its connection is closed
 * (fix/timeouts). Uses a real listening server and a raw socket: the timeout is enforced by
 * Node's HTTP server, so it is measured in real time.
 */
import { connect } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeClock } from '../src/clock.js';
import type { Db } from '../src/db/pool.js';
import { buildTestApp } from './helpers/app.js';
import { createTestDb } from './helpers/db.js';

describe('HTTP request timeout', () => {
  let db: Db;

  beforeAll(async () => {
    db = await createTestDb(new FakeClock(new Date('2026-12-10T12:00:00Z')));
  });

  afterAll(async () => {
    await db.end();
  });

  it('a request body that never finishes arriving is cut off with 408', async () => {
    const { app } = buildTestApp(db, new FakeClock(new Date('2026-12-10T12:00:00Z')), { HTTP_REQUEST_TIMEOUT_MS: '300' });
    await app.listen({ host: '127.0.0.1', port: 0 });
    const { port } = app.server.address() as { port: number };
    try {
      const started = performance.now();
      const answer = await new Promise<string>((resolve) => {
        const socket = connect(port, '127.0.0.1');
        let received = '';
        socket.on('data', (d) => (received += d.toString()));
        socket.on('close', () => resolve(received));
        // Headers promise 100 bytes of body; only 1 byte ever arrives.
        socket.write(
          'POST /api/auth/login HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\nContent-Length: 100\r\n\r\n{',
        );
      });
      expect(answer).toMatch(/^HTTP\/1\.1 408/);
      expect(performance.now() - started).toBeLessThan(3_000);
    } finally {
      await app.close();
    }
  });
});
