import { buildProviderApp } from './app.js';
import { loadConfig } from './config.js';
import { deliverWebhook } from './delivery.js';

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

  const shutdown = async (signal: string): Promise<void> => {
    app.log.info(`${signal} received, shutting down`);
    await app.close();
    // Let deliveries in flight finish their current attempt sequence.
    await Promise.allSettled(pending);
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));

  await app.listen({ host: config.host, port: config.port });
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
