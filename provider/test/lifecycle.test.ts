import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createGracefulShutdown } from '../src/lifecycle.js';

// Fake timers: the deadline is tested without real waiting.
describe('graceful shutdown', () => {
  let exits: number[];
  let order: string[];
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

  beforeEach(() => {
    vi.useFakeTimers();
    exits = [];
    order = [];
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const step = (name: string, run: () => Promise<void> = async () => undefined) => ({
    name,
    run: async () => {
      order.push(name);
      await run();
    },
  });
  const make = (steps: ReturnType<typeof step>[], deadlineMs = 8_000) =>
    createGracefulShutdown({ steps, deadlineMs, log, exit: (code) => exits.push(code) });

  it('runs the steps in order and exits 0', async () => {
    await make([step('jobs'), step('http'), step('db')])('SIGTERM');
    expect(order).toEqual(['jobs', 'http', 'db']);
    expect(exits).toEqual([0]);
    // The deadline was cleared: nothing fires later.
    await vi.advanceTimersByTimeAsync(60_000);
    expect(exits).toEqual([0]);
  });

  it('a second signal does not run the steps again', async () => {
    const shutdown = make([step('jobs'), step('db')]);
    const first = shutdown('SIGTERM');
    const second = shutdown('SIGTERM');
    void shutdown('SIGINT');
    await Promise.all([first, second]);
    expect(order).toEqual(['jobs', 'db']);
    expect(exits).toEqual([0]);
    expect(log.warn).toHaveBeenCalledTimes(2);
  });

  it('forces exit 1 at the deadline when a step hangs', async () => {
    void make([step('http', () => new Promise(() => {})), step('db')], 8_000)('SIGTERM');
    await vi.advanceTimersByTimeAsync(7_999);
    expect(exits).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(exits).toEqual([1]);
    expect(log.error).toHaveBeenCalledWith(expect.anything(), 'shutdown deadline exceeded, forcing exit');
  });

  it('a failing step does not skip the next ones, and the exit code says it failed', async () => {
    await make([
      step('http', async () => {
        throw new Error('boom');
      }),
      step('db'),
    ])('SIGTERM');
    expect(order).toEqual(['http', 'db']);
    expect(exits).toEqual([1]);
  });
});
