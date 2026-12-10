import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildProviderApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import type { WebhookEvent } from '../src/delivery.js';
import { signPayLink, type PayLinkParams } from '../src/signing.js';

const SECRET = 'test-secret-test-secret-test-secret!!';
const PAYMENT = '6f1c2a54-3b1e-4c8a-9d2f-0a1b2c3d4e5f';
const RETURN = 'http://localhost:8080/checkout/return';
const NOW = new Date('2026-12-10T12:00:00Z');
const NOW_S = NOW.getTime() / 1000;

/** A link exactly as the store would sign it, with optional overrides after signing. */
function link(overrides: Partial<Record<string, string>> = {}, params: Partial<PayLinkParams> = {}) {
  const p: PayLinkParams = {
    paymentId: PAYMENT,
    amountCents: 1999,
    description: 'BMW M3 E46 x1',
    returnUrl: RETURN,
    expires: NOW_S + 3600,
    ...params,
  };
  return {
    amount_cents: String(p.amountCents),
    description: p.description,
    return_url: p.returnUrl,
    expires: String(p.expires),
    sig: signPayLink(SECRET, p),
    ...overrides,
  };
}

describe('mock provider', () => {
  let app: FastifyInstance;
  let sent: WebhookEvent[];
  let now: Date;

  beforeEach(() => {
    sent = [];
    now = NOW;
    app = buildProviderApp({
      config: loadConfig({
        MERCHANT_WEBHOOK_URL: 'http://backend/hook',
        ALLOWED_RETURN_ORIGINS: 'http://localhost:8080',
        PAYMENT_PROVIDER_SECRET: SECRET,
      }),
      sendWebhook: (e) => sent.push(e),
      now: () => now,
    });
  });

  afterEach(async () => {
    await app.close();
  });

  const page = (query: Record<string, string>) => app.inject({ method: 'GET', url: `/pay/${PAYMENT}`, query });
  const pay = (outcome: string, fields: Record<string, string> = link()) =>
    app.inject({ method: 'POST', url: `/pay/${PAYMENT}`, payload: { ...fields, outcome } });

  it('renders a correctly signed link with the amount, the buttons and strict security headers', async () => {
    const res = await page(link());
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('$19.99');
    expect(res.body).toContain('value="succeeded"');
    expect(res.body).toContain('value="failed"');
    expect(res.body).toContain('Pay (deliver webhook twice, demo)');
    expect(res.headers['content-security-policy']).toContain("default-src 'none'");
  });

  describe('tampered links are refused', () => {
    it('amount changed in the URL', async () => {
      const res = await page(link({ amount_cents: '1' }));
      expect(res.statusCode).toBe(400);
      expect(res.body).toContain('altered');
    });

    it('amount changed in the form before submitting: no webhook is sent', async () => {
      expect((await pay('succeeded', link({ amount_cents: '1' }))).statusCode).toBe(400);
      expect(sent).toHaveLength(0);
    });

    it('description, return URL, expiry, payment id or signature changed', async () => {
      for (const bad of [
        link({ description: 'Free stuff' }),
        link({ return_url: 'http://localhost:8080/other' }),
        link({ expires: String(NOW_S + 999_999) }),
        link({ sig: '0'.repeat(64) }),
        link({ sig: 'not-hex' }),
      ]) {
        expect((await page(bad)).statusCode).toBe(400);
      }
      const otherPayment = await app.inject({ method: 'GET', url: '/pay/7f1c2a54-3b1e-4c8a-9d2f-0a1b2c3d4e5f', query: link() });
      expect(otherPayment.statusCode).toBe(400);
    });

    it('an expired link', async () => {
      now = new Date((NOW_S + 3601) * 1000);
      expect((await page(link())).statusCode).toBe(410);
      expect((await pay('succeeded')).statusCode).toBe(410);
      expect(sent).toHaveLength(0);
    });

    it('a validly signed link to a return origin that is not allowed (no open redirect)', async () => {
      const evil = link({}, { returnUrl: 'https://evil.example/steal' });
      expect((await page(evil)).statusCode).toBe(400);
      expect((await pay('succeeded', evil)).statusCode).toBe(400);
      expect(sent).toHaveLength(0);
    });
  });

  it('escapes the description (no HTML injection)', async () => {
    const res = await page(link({}, { description: '<script>alert(1)</script>' }));
    expect(res.statusCode).toBe(200);
    expect(res.body).not.toContain('<script>alert(1)</script>');
    expect(res.body).toContain('&lt;script&gt;');
  });

  it('sends a webhook with the signed amount and redirects back with 303', async () => {
    const res = await pay('succeeded');
    expect(res.statusCode).toBe(303);
    const back = new URL(res.headers.location as string);
    expect(back.origin + back.pathname).toBe(RETURN);
    expect(back.searchParams.get('payment_id')).toBe(PAYMENT);
    expect(back.searchParams.get('redirect_status')).toBe('succeeded');
    expect(sent).toEqual([
      { event_id: expect.stringMatching(/^evt_/), payment_id: PAYMENT, status: 'succeeded', amount_cents: 1999 },
    ]);
  });

  it('allows paying again after a failure, but an intent succeeds at most once', async () => {
    expect((await pay('failed')).statusCode).toBe(303);
    expect((await pay('succeeded')).statusCode).toBe(303);
    expect((await pay('succeeded')).statusCode).toBe(409);
    expect((await page(link())).statusCode).toBe(409);
    expect(sent.map((e) => e.status)).toEqual(['failed', 'succeeded']);
    expect(new Set(sent.map((e) => e.event_id)).size).toBe(2);
  });

  it('demo button: one success, the same event delivered twice', async () => {
    const res = await pay('succeeded_twice');
    expect(res.statusCode).toBe(303);
    expect(sent).toHaveLength(2);
    expect(sent[0]).toEqual(sent[1]);
    expect(sent[0]).toMatchObject({ payment_id: PAYMENT, status: 'succeeded', amount_cents: 1999 });
  });

  it('rejects an unknown outcome', async () => {
    expect((await pay('refunded')).statusCode).toBe(400);
    expect(sent).toHaveLength(0);
  });
});
