import { z } from 'zod';

const envSchema = z.object({
  HOST: z.string().default('0.0.0.0'),
  PORT: z.coerce.number().int().positive().default(4000),
  // Where the merchant (DropVault backend) receives webhooks.
  MERCHANT_WEBHOOK_URL: z.url(),
  // Browser redirects after payment go only to these origins (no open redirect).
  ALLOWED_RETURN_ORIGINS: z
    .string()
    .min(1)
    .transform((v) => v.split(',').map((o) => o.trim()))
    .pipe(z.array(z.url())),
  // Shared with the store: verifies pay links, signs webhooks. Required.
  PAYMENT_PROVIDER_SECRET: z.string().min(32, 'must be at least 32 characters'),
  // Hard limit for graceful shutdown; must stay below the container stop grace period (10 s).
  SHUTDOWN_DEADLINE_MS: z.coerce.number().int().min(100).default(8_000),
  WEBHOOK_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(20).default(6),
  WEBHOOK_BASE_DELAY_MS: z.coerce.number().int().min(10).default(500),
});

export interface ProviderConfig {
  host: string;
  port: number;
  merchantWebhookUrl: string;
  allowedReturnOrigins: string[];
  secret: string;
  shutdownDeadlineMs: number;
  webhookMaxAttempts: number;
  webhookBaseDelayMs: number;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ProviderConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const details = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid configuration: ${details}`);
  }
  const e = parsed.data;
  return {
    host: e.HOST,
    port: e.PORT,
    merchantWebhookUrl: e.MERCHANT_WEBHOOK_URL,
    allowedReturnOrigins: e.ALLOWED_RETURN_ORIGINS.map((o) => new URL(o).origin),
    secret: e.PAYMENT_PROVIDER_SECRET,
    shutdownDeadlineMs: e.SHUTDOWN_DEADLINE_MS,
    webhookMaxAttempts: e.WEBHOOK_MAX_ATTEMPTS,
    webhookBaseDelayMs: e.WEBHOOK_BASE_DELAY_MS,
  };
}
