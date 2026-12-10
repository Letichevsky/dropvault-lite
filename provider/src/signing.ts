import { createHmac, timingSafeEqual } from 'node:crypto';

/*
 * Provider side of the signing scheme shared with the store (HMAC-SHA256, shared secret).
 * It mirrors backend/src/payments/signing.ts on purpose: in reality the two sides are
 * different companies, each with its own implementation of the documented scheme.
 *
 *  - Pay links are verified here: the browser cannot change amount, payment id, return URL
 *    or expiry.
 *  - Webhooks are signed here: header `X-Signature: t=<unix seconds>,v1=<hex HMAC of
 *    "<t>.<raw body>">`, a fresh timestamp on every delivery attempt.
 */

const hmacHex = (secret: string, message: string) => createHmac('sha256', secret).update(message).digest('hex');

export interface PayLinkParams {
  paymentId: string;
  amountCents: number;
  description: string;
  returnUrl: string;
  expires: number;
}

const payLinkMessage = (p: PayLinkParams) =>
  JSON.stringify(['pay-link-v1', p.paymentId, p.amountCents, p.description, p.returnUrl, p.expires]);

export function signPayLink(secret: string, params: PayLinkParams): string {
  return hmacHex(secret, payLinkMessage(params));
}

/** Constant-time check of a pay link signature. */
export function verifyPayLink(secret: string, params: PayLinkParams, signature: string): boolean {
  if (!/^[0-9a-f]{64}$/.test(signature)) return false;
  return timingSafeEqual(Buffer.from(signPayLink(secret, params), 'hex'), Buffer.from(signature, 'hex'));
}

export function signWebhook(secret: string, timestamp: number, rawBody: string): string {
  return `t=${timestamp},v1=${hmacHex(secret, `${timestamp}.${rawBody}`)}`;
}
