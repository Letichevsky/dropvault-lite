import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { deliverWebhook, type WebhookEvent } from '../src/delivery.js';

const SECRET = 'test-secret-test-secret-test-secret!!';
const event: WebhookEvent = {
  event_id: 'evt_1',
  payment_id: '00000000-0000-4000-8000-000000000001',
  status: 'succeeded',
  amount_cents: 1999,
};

function fakeFetch(responses: Array<number | Error>) {
  const calls: Array<{ url: string; raw: string; signature: string }> = [];
  const returned: Response[] = [];
  const fn = (async (url: string, init: RequestInit) => {
    calls.push({ url, raw: init.body as string, signature: (init.headers as Record<string, string>)['x-signature']! });
    const next = responses.shift();
    if (next instanceof Error) throw next;
    const res = new Response(JSON.stringify({ error: `status ${next ?? 200}` }), { status: next ?? 200 });
    returned.push(res);
    return res;
  }) as unknown as typeof fetch;
  return { fn, calls, returned };
}

const noSleep = async () => undefined;
const base = { url: 'http://merchant/hook', secret: SECRET, maxAttempts: 5, baseDelayMs: 1, sleep: noSleep };

describe('deliverWebhook', () => {
  it('signs the raw body with a timestamp: t=<unix>,v1=HMAC-SHA256("<t>.<body>")', async () => {
    const { fn, calls } = fakeFetch([200]);
    await deliverWebhook(event, { ...base, fetch: fn, now: () => new Date('2026-12-10T12:00:00Z') });
    const t = 1_796_904_000;
    const expected = createHmac('sha256', SECRET).update(`${t}.${calls[0]!.raw}`).digest('hex');
    expect(calls[0]!.signature).toBe(`t=${t},v1=${expected}`);
    expect(JSON.parse(calls[0]!.raw)).toEqual(event);
  });

  it('retries 5xx and network errors with the same event, re-signing each attempt', async () => {
    const { fn, calls } = fakeFetch([503, new Error('ECONNREFUSED'), 200]);
    const delays: number[] = [];
    let clock = 1_796_904_000_000;
    const result = await deliverWebhook(event, {
      ...base,
      baseDelayMs: 100,
      fetch: fn,
      now: () => new Date((clock += 1000)),
      sleep: async (ms) => void delays.push(ms),
    });
    expect(result).toBe('delivered');
    expect(calls).toHaveLength(3);
    expect(new Set(calls.map((c) => JSON.parse(c.raw).event_id))).toEqual(new Set(['evt_1']));
    expect(new Set(calls.map((c) => c.signature)).size).toBe(3); // fresh timestamp each time
    expect(delays).toEqual([100, 200]); // exponential backoff
  });

  it('retries 401 (clock skew, secret rotation): each attempt is re-signed', async () => {
    const { fn, calls } = fakeFetch([401, 401, 200]);
    expect(await deliverWebhook(event, { ...base, fetch: fn })).toBe('delivered');
    expect(calls).toHaveLength(3);
  });

  it('reads every response body, so no connection is left waiting', async () => {
    const { fn, returned } = fakeFetch([503, 422]);
    expect(await deliverWebhook(event, { ...base, fetch: fn })).toBe('rejected');
    expect(returned).toHaveLength(2);
    expect(returned.every((r) => r.bodyUsed)).toBe(true);
  });

  it('stops on a permanent 4xx rejection', async () => {
    const { fn, calls } = fakeFetch([422]);
    expect(await deliverWebhook(event, { ...base, fetch: fn })).toBe('rejected');
    expect(calls).toHaveLength(1);
  });

  it('retries 429 and 408', async () => {
    const { fn, calls } = fakeFetch([429, 408, 200]);
    expect(await deliverWebhook(event, { ...base, fetch: fn })).toBe('delivered');
    expect(calls).toHaveLength(3);
  });

  it('gives up after maxAttempts', async () => {
    const { fn, calls } = fakeFetch([500, 500, 500]);
    expect(await deliverWebhook(event, { ...base, maxAttempts: 3, fetch: fn })).toBe('gave_up');
    expect(calls).toHaveLength(3);
  });
});
