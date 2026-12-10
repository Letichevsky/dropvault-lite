import { describe, expect, it } from 'vitest';
import { deliverWebhook, type WebhookEvent } from '../src/delivery.js';

const event: WebhookEvent = { event_id: 'evt_1', payment_id: '00000000-0000-4000-8000-000000000001', status: 'succeeded' };

function fakeFetch(responses: Array<number | Error>) {
  const calls: Array<{ url: string; body: unknown }> = [];
  const fn = (async (url: string, init: RequestInit) => {
    calls.push({ url, body: JSON.parse(init.body as string) });
    const next = responses.shift();
    if (next instanceof Error) throw next;
    return new Response(null, { status: next ?? 200 });
  }) as unknown as typeof fetch;
  return { fn, calls };
}

const noSleep = async () => undefined;

describe('deliverWebhook', () => {
  it('retries 5xx and network errors with the same event id until 2xx', async () => {
    const { fn, calls } = fakeFetch([503, new Error('ECONNREFUSED'), 200]);
    const delays: number[] = [];
    const result = await deliverWebhook(event, {
      url: 'http://merchant/hook',
      maxAttempts: 5,
      baseDelayMs: 100,
      fetch: fn,
      sleep: async (ms) => void delays.push(ms),
    });
    expect(result).toBe('delivered');
    expect(calls).toHaveLength(3);
    expect(calls.every((c) => (c.body as WebhookEvent).event_id === 'evt_1')).toBe(true);
    expect(delays).toEqual([100, 200]); // exponential backoff
  });

  it('stops on a permanent 4xx rejection', async () => {
    const { fn, calls } = fakeFetch([404]);
    expect(await deliverWebhook(event, { url: 'u', maxAttempts: 5, baseDelayMs: 1, fetch: fn, sleep: noSleep })).toBe(
      'rejected',
    );
    expect(calls).toHaveLength(1);
  });

  it('retries 429 and 408', async () => {
    const { fn, calls } = fakeFetch([429, 408, 200]);
    expect(await deliverWebhook(event, { url: 'u', maxAttempts: 5, baseDelayMs: 1, fetch: fn, sleep: noSleep })).toBe(
      'delivered',
    );
    expect(calls).toHaveLength(3);
  });

  it('gives up after maxAttempts', async () => {
    const { fn, calls } = fakeFetch([500, 500, 500]);
    expect(await deliverWebhook(event, { url: 'u', maxAttempts: 3, baseDelayMs: 1, fetch: fn, sleep: noSleep })).toBe(
      'gave_up',
    );
    expect(calls).toHaveLength(3);
  });
});
