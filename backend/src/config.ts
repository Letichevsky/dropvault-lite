import { z } from 'zod';

const envSchema = z.object({
  HOST: z.string().default('0.0.0.0'),
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  // Reservation window from the brief: configurable, default 5 minutes.
  RESERVATION_TTL_MINUTES: z.coerce.number().int().min(1).max(60).default(5),
});

export interface Config {
  host: string;
  port: number;
  databaseUrl: string;
  reservationTtlMinutes: number;
}

/** Parses and validates configuration. Fails fast with a readable error. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid configuration: ${details}`);
  }
  const e = parsed.data;
  return {
    host: e.HOST,
    port: e.PORT,
    databaseUrl: e.DATABASE_URL,
    reservationTtlMinutes: e.RESERVATION_TTL_MINUTES,
  };
}
