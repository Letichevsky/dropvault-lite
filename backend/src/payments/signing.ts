import { createHmac, timingSafeEqual } from 'node:crypto';

/*
 * Message authentication between the store and the payment provider (shared secret,
 * HMAC-SHA256), in both directions:
 *
 *  - Pay link (store -> browser -> provider): the store signs the payment id, amount,
 *    description, return URL and link expiry. The browser can see but not change them;
 *    the provider refuses a link whose signature does not match.
 *  - Webhook (provider -> store): the provider signs "<unix timestamp>.<raw body>" and sends
 *    `X-Signature: t=<timestamp>,v1=<hex>`. The store verifies over the exact raw bytes,
 *    in constant time, and refuses timestamps outside a tolerance window (replay of an old
 *    captured request). Within the window a replay is harmless: event ids are idempotent.
 *
 * Same scheme as Stripe's webhook signatures.
 */

export const SIGNATURE_HEADER = 'x-signature';

const hmacHex = (secret: string, message: string) => createHmac('sha256', secret).update(message).digest('hex');

/** Constant-time comparison of two hex digests; false for anything malformed. */
function safeEqualHex(expectedHex: string, actualHex: string): boolean {
  if (!/^[0-9a-f]{64}$/.test(actualHex)) return false;
  return timingSafeEqual(Buffer.from(expectedHex, 'hex'), Buffer.from(actualHex, 'hex'));
}

// ---------- pay link ----------

export interface PayLinkParams {
  paymentId: string;
  amountCents: number;
  description: string;
  returnUrl: string;
  /** Unix seconds after which the provider refuses the link. */
  expires: number;
}

/** JSON array as the canonical form: unambiguous even if a value contains separators. */
const payLinkMessage = (p: PayLinkParams) =>
  JSON.stringify(['pay-link-v1', p.paymentId, p.amountCents, p.description, p.returnUrl, p.expires]);

export function signPayLink(secret: string, params: PayLinkParams): string {
  return hmacHex(secret, payLinkMessage(params));
}

// ---------- webhook ----------

export function signWebhook(secret: string, timestamp: number, rawBody: string | Buffer): string {
  return `t=${timestamp},v1=${hmacHex(secret, `${timestamp}.${rawBody.toString()}`)}`;
}

export type WebhookSignatureResult =
  | { ok: true }
  | { ok: false; reason: 'missing' | 'malformed' | 'stale' | 'mismatch' };

export function verifyWebhookSignature(
  secret: string,
  header: string | undefined,
  rawBody: Buffer,
  now: Date,
  toleranceSeconds: number,
): WebhookSignatureResult {
  if (!header) return { ok: false, reason: 'missing' };
  const match = /^t=(\d{1,12}),v1=([0-9a-f]+)$/.exec(header.trim());
  if (!match) return { ok: false, reason: 'malformed' };
  const timestamp = Number(match[1]);
  const signature = match[2]!;

  // Check freshness first: it is cheap and does not depend on the secret.
  if (Math.abs(now.getTime() / 1000 - timestamp) > toleranceSeconds) return { ok: false, reason: 'stale' };

  const expected = hmacHex(secret, `${timestamp}.${rawBody.toString('utf8')}`);
  return safeEqualHex(expected, signature) ? { ok: true } : { ok: false, reason: 'mismatch' };
}
