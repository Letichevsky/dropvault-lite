/*
 * Graceful shutdown with a hard deadline.
 *
 *  - Runs the steps once, in order. A repeated signal (second SIGTERM, Ctrl+C twice) is
 *    logged and ignored, so nothing is closed twice (pool.end() twice would throw).
 *  - Each step is isolated: if one fails, the next still runs (the DB pool is always ended).
 *  - A hard deadline ends the process with exit code 1 if the steps have not finished,
 *    whatever is still pending. It must stay below the container's stop grace period, so
 *    the process exits on its own terms instead of being SIGKILLed.
 *
 * Long-lived responses (the SSE streams that come next) must end in a Fastify `preClose`
 * hook: app.close() waits for in-flight requests, and a stream never finishes by itself.
 * The deadline is the last safety net, not the plan.
 */

export interface ShutdownStep {
  name: string;
  run: () => Promise<void>;
}

export interface ShutdownLog {
  info(obj: object, msg: string): void;
  warn(obj: object, msg: string): void;
  error(obj: object, msg: string): void;
}

export function createGracefulShutdown(opts: {
  steps: ShutdownStep[];
  deadlineMs: number;
  log: ShutdownLog;
  exit: (code: number) => void;
}): (signal: string) => Promise<void> {
  let inProgress: Promise<void> | null = null;

  return (signal: string) => {
    if (inProgress) {
      opts.log.warn({ signal }, 'shutdown already in progress, signal ignored');
      return inProgress;
    }
    opts.log.info({ signal, deadlineMs: opts.deadlineMs }, 'shutting down');

    // Not unref'd on purpose: if a step waits on a promise that never settles and nothing
    // else keeps the event loop alive, Node would otherwise exit 0 as if all went well.
    const deadline = setTimeout(() => {
      opts.log.error({ deadlineMs: opts.deadlineMs }, 'shutdown deadline exceeded, forcing exit');
      opts.exit(1);
    }, opts.deadlineMs);

    inProgress = (async () => {
      let failed = false;
      for (const step of opts.steps) {
        try {
          await step.run();
        } catch (err) {
          failed = true;
          opts.log.error({ err, step: step.name }, 'shutdown step failed');
        }
      }
      clearTimeout(deadline);
      opts.log.info({ failed }, 'shutdown complete');
      opts.exit(failed ? 1 : 0);
    })();
    return inProgress;
  };
}
