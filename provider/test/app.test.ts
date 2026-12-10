import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildProviderApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import type { WebhookEvent } from '../src/delivery.js';

const PAYMENT = '6f1c2a54-3b1e-4c8a-9d2f-0a1b2c3d4e5f';
const RETURN = 'http://localhost:8080/checkout/return';

describe('mock provider', () => {
  let app: FastifyInstance;
  let sent: WebhookEvent[];

  beforeEach(() => {
    sent = [];
    app = buildProviderApp({
      config: loadConfig({ MERCHANT_WEBHOOK_URL: 'http://backend/hook', ALLOWED_RETURN_ORIGINS: 'http://localhost:8080' }),
      sendWebhook: (e) => sent.push(e),
    });
  });

  afterEach(async () => {
    await app.close();
  });

  const page = (q: Record<string, string>) =>
    app.inject({ method: 'GET', url: `/pay/${PAYMENT}`, query: { amount_cents: '1999', description: 'BMW M3 E46 x1', return_url: RETURN, ...q } });
  const pay = (outcome: string, returnUrl = RETURN) =>
    app.inject({ method: 'POST', url: `/pay/${PAYMENT}`, payload: { outcome, return_url: returnUrl } });

  it('renders the pay page with the amount, both buttons and strict security headers', async () => {
    const res = await page({});
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('$19.99');
    expect(res.body).toContain('value="succeeded"');
    expect(res.body).toContain('value="failed"');
    expect(res.body).toContain('Pay (deliver webhook twice, demo)');
    expect(res.headers['content-security-policy']).toContain("default-src 'none'");
  });

  it('escapes the description (no HTML injection)', async () => {
    const res = await page({ description: '<script>alert(1)</script>' });
    expect(res.body).not.toContain('<script>alert(1)</script>');
    expect(res.body).toContain('&lt;script&gt;');
  });

  it('refuses a return URL outside the allowed origins (no open redirect)', async () => {
    expect((await page({ return_url: 'https://evil.example/steal' })).statusCode).toBe(400);
    expect((await pay('succeeded', 'https://evil.example/steal')).statusCode).toBe(400);
    expect(sent).toHaveLength(0);
  });

  it('refuses a malformed payment id or amount', async () => {
    expect((await app.inject({ method: 'GET', url: '/pay/not-a-uuid' })).statusCode).toBe(400);
    expect((await page({ amount_cents: '-5' })).statusCode).toBe(400);
  });

  it('records the outcome, sends a webhook and redirects back with 303', async () => {
    const res = await pay('succeeded');
    expect(res.statusCode).toBe(303);
    const back = new URL(res.headers.location as string);
    expect(back.origin + back.pathname).toBe(RETURN);
    expect(back.searchParams.get('payment_id')).toBe(PAYMENT);
    expect(back.searchParams.get('redirect_status')).toBe('succeeded');
    expect(sent).toEqual([{ event_id: expect.stringMatching(/^evt_/), payment_id: PAYMENT, status: 'succeeded' }]);
  });

  it('allows paying again after a failure, but an intent succeeds at most once', async () => {
    expect((await pay('failed')).statusCode).toBe(303);
    expect((await pay('succeeded')).statusCode).toBe(303);
    expect((await pay('succeeded')).statusCode).toBe(409);
    expect((await page({})).statusCode).toBe(409);
    expect(sent.map((e) => e.status)).toEqual(['failed', 'succeeded']);
    expect(new Set(sent.map((e) => e.event_id)).size).toBe(2);
  });

  it('demo button: one success, the same event delivered twice', async () => {
    const res = await pay('succeeded_twice');
    expect(res.statusCode).toBe(303);
    expect(new URL(res.headers.location as string).searchParams.get('redirect_status')).toBe('succeeded');
    expect(sent).toHaveLength(2);
    expect(sent[0]).toEqual(sent[1]);
    expect(sent[0]).toMatchObject({ payment_id: PAYMENT, status: 'succeeded' });
    expect((await pay('succeeded')).statusCode).toBe(409);
  });

  it('rejects an unknown outcome', async () => {
    expect((await pay('refunded')).statusCode).toBe(400);
    expect(sent).toHaveLength(0);
  });
});
