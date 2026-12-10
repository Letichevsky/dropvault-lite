import { EventEmitter } from 'node:events';
import type { ServerResponse } from 'node:http';
import { describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../src/clock.js';
import type { Db } from '../src/db/pool.js';
import { LiveHub } from '../src/live/hub.js';

/** A response whose socket buffer is full: write() returns false. */
function stalledResponse() {
  const res = new EventEmitter() as EventEmitter & { writableEnded: boolean; destroyed: boolean };
  return Object.assign(res, {
    writableEnded: false,
    destroyed: false,
    write: vi.fn(() => false),
    end: vi.fn(),
    destroy: vi.fn(function (this: typeof res) {
      this.destroyed = true;
      this.emit('close');
    }),
  });
}

describe('LiveHub', () => {
  const hub = () =>
    new LiveHub({
      db: {} as Db,
      clock: new FakeClock(new Date('2026-12-10T12:00:00Z')),
      log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
      heartbeatMs: 60_000,
      maxConnections: 10,
      maxConnectionsPerIp: 10,
      maxLifetimeMs: 60_000,
      coalesceMs: 10,
    });

  it('drops a client that stops reading instead of buffering without limit', () => {
    const h = hub();
    const res = stalledResponse();
    h.open(res as unknown as ServerResponse, '10.0.0.1', null);
    expect(res.destroy).toHaveBeenCalledTimes(1);
    expect(h.size).toBe(0);
    expect(h.admit('10.0.0.1')).toEqual({ ok: true }); // its slot was freed
  });

  it('refuses new streams once shutdown has started', () => {
    const h = hub();
    h.closeAll();
    expect(h.admit('10.0.0.1')).toMatchObject({ ok: false, status: 503, error: 'SHUTTING_DOWN' });
  });

  it('ignores malformed notifications', () => {
    const h = hub();
    expect(() => h.onNotification('offer_stock', 'not-a-uuid')).not.toThrow();
    expect(() => h.onNotification('payment_status', '{broken')).not.toThrow();
    expect(() => h.onNotification('unknown', 'x')).not.toThrow();
  });
});
