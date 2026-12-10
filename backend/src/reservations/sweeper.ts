import type { FastifyBaseLogger } from 'fastify';
import type { Clock } from '../clock.js';
import type { Db } from '../db/pool.js';
import { sweepExpired } from './service.js';

export interface Sweeper {
  /** Stops scheduling and waits for a pass in progress to finish. */
  stop(): Promise<void>;
}

/**
 * Runs sweepExpired every intervalMs. The timer only paces the loop; business time
 * still comes from the injected clock. The next pass is scheduled only after the
 * previous one finishes (setTimeout chain, not setInterval), so passes never overlap
 * on a slow database. Errors are logged and the loop continues.
 */
export function startSweeper(deps: { db: Db; clock: Clock; log: FastifyBaseLogger }, intervalMs: number): Sweeper {
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  let running: Promise<void> = Promise.resolve();

  const tick = (): void => {
    running = sweepExpired(deps)
      .then((released) => {
        if (released > 0) deps.log.info({ released }, 'expired reservations released');
      })
      .catch((err: unknown) => deps.log.error({ err }, 'reservation sweep failed'))
      .finally(() => {
        if (!stopped) timer = setTimeout(tick, intervalMs).unref();
      });
  };
  timer = setTimeout(tick, intervalMs).unref();

  return {
    async stop() {
      stopped = true;
      clearTimeout(timer);
      await running;
    },
  };
}
