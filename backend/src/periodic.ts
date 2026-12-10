import type { FastifyBaseLogger } from 'fastify';

export interface PeriodicJob {
  /** Stops scheduling and waits for a run in progress to finish. */
  stop(): Promise<void>;
}

/**
 * Runs `run` every intervalMs. The timer only paces the loop; business time comes from
 * the injected clock inside `run`. The next run is scheduled only after the previous one
 * finishes (setTimeout chain, not setInterval), so runs never overlap on a slow database.
 * Errors are logged and the loop continues.
 */
export function startPeriodicJob(opts: {
  name: string;
  intervalMs: number;
  log: FastifyBaseLogger;
  run: () => Promise<number>;
}): PeriodicJob {
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  let running: Promise<void> = Promise.resolve();

  const tick = (): void => {
    running = opts
      .run()
      .then((count) => {
        if (count > 0) opts.log.info({ job: opts.name, count }, 'periodic job done');
      })
      .catch((err: unknown) => opts.log.error({ err, job: opts.name }, 'periodic job failed'))
      .finally(() => {
        if (!stopped) timer = setTimeout(tick, opts.intervalMs).unref();
      });
  };
  timer = setTimeout(tick, opts.intervalMs).unref();

  return {
    async stop() {
      stopped = true;
      clearTimeout(timer);
      await running;
    },
  };
}
