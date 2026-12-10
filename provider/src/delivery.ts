import { signWebhook } from './signing.js';

/*
 * Webhook delivery with at-least-once semantics, like a real payment provider:
 *  - the same event (same event_id) is retried until the merchant answers 2xx;
 *  - network errors, timeouts, 5xx, 408 and 429 are retried with exponential backoff;
 *  - any other 4xx is permanent (the merchant rejected the event), so it stops.
 * The merchant must therefore be idempotent: it can receive one event several times.
 */

export interface WebhookEvent {
  event_id: string;
  payment_id: string;
  status: 'succeeded' | 'failed';
  /** The amount actually charged, taken from the signed pay link. */
  amount_cents: number;
}

export interface DeliveryOptions {
  url: string;
  /** Signs every attempt (fresh timestamp each time, like real providers). */
  secret: string;
  now?: () => Date;
  maxAttempts: number;
  baseDelayMs: number;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  log?: (msg: string, data: Record<string, unknown>) => void;
  attemptTimeoutMs?: number;
}

export type DeliveryResult = 'delivered' | 'rejected' | 'gave_up';

const realSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function isRetryable(status: number): boolean {
  return status >= 500 || status === 408 || status === 429;
}

export async function deliverWebhook(event: WebhookEvent, options: DeliveryOptions): Promise<DeliveryResult> {
  const doFetch = options.fetch ?? fetch;
  const sleep = options.sleep ?? realSleep;
  const log = options.log ?? (() => undefined);
  const now = options.now ?? (() => new Date());
  const body = JSON.stringify(event);

  for (let attempt = 1; attempt <= options.maxAttempts; attempt++) {
    try {
      const timestamp = Math.floor(now().getTime() / 1000);
      const res = await doFetch(options.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-signature': signWebhook(options.secret, timestamp, body) },
        body,
        signal: AbortSignal.timeout(options.attemptTimeoutMs ?? 5_000),
      });
      if (res.ok) {
        log('webhook delivered', { ...event, attempt, status: res.status });
        return 'delivered';
      }
      if (!isRetryable(res.status)) {
        log('webhook rejected by merchant, not retrying', { ...event, attempt, status: res.status });
        return 'rejected';
      }
      log('webhook failed, will retry', { ...event, attempt, status: res.status });
    } catch (err) {
      log('webhook delivery error, will retry', { ...event, attempt, error: (err as Error).message });
    }
    if (attempt < options.maxAttempts) await sleep(options.baseDelayMs * 2 ** (attempt - 1));
  }
  log('webhook delivery gave up', { ...event, attempts: options.maxAttempts });
  return 'gave_up';
}
