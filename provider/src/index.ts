import { buildProviderApp } from './app.js';
import { loadConfig } from './config.js';
import { deliverWebhook } from './delivery.js';
import { createGracefulShutdown } from './lifecycle.js';

async function main(): Promise<void> {
  const config = loadConfig();
  const pending = new Set<Promise<unknown>>();

  const app = buildProviderApp({
    config,
    sendWebhook: (event) => {
      // Fire and forget, like a real provider; the browser is redirected without waiting.
      const delivery = deliverWebhook(event, {
        url: config.merchantWebhookUrl,
        secret: config.secret,
        maxAttempts: config.webhookMaxAttempts,
        baseDelayMs: config.webhookBaseDelayMs,
        log: (msg, data) => app.log.info(data, msg),
      }).finally(() => pending.delete(delivery));
      pending.add(delivery);
    },
  });

  // Deliveries in flight get until the deadline to finish. Retries can take ~45 s, so some
  // may be cut off: this mock keeps them in memory only. A real provider would persist them
  // in a durable queue and resume after restart.
  const shutdown = createGracefulShutdown({
    deadlineMs: config.shutdownDeadlineMs,
    log: app.log,
    exit: (code) => process.exit(code),
    steps: [
      { name: 'http server', run: () => app.close() },
      {
        name: 'webhook deliveries in flight',
        run: async () => {
          if (pending.size > 0) app.log.info({ count: pending.size }, 'waiting for webhook deliveries');
          await Promise.allSettled(pending);
        },
      },
    ],
  });
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));

  await app.listen({ host: config.host, port: config.port });
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
