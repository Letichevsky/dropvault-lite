import { createHmac } from 'node:crypto';
import type { InjectOptions } from 'fastify';
import type { Db } from '../../src/db/pool.js';

/** The secret buildTestApp configures. */
export const TEST_PAYMENT_SECRET = 'test-payment-secret-0123456789-abcdefgh';

/**
 * A webhook request signed exactly like the provider signs it. The HMAC is computed here
 * independently (not with the app's own signing code), so the tests check the documented
 * scheme rather than the implementation against itself.
 */
export function signedWebhook(
  body: unknown,
  opts: { now: Date; secret?: string; timestamp?: number; raw?: string },
): InjectOptions {
  const raw = opts.raw ?? JSON.stringify(body);
  const t = opts.timestamp ?? Math.floor(opts.now.getTime() / 1000);
  const v1 = createHmac('sha256', opts.secret ?? TEST_PAYMENT_SECRET).update(`${t}.${raw}`).digest('hex');
  return {
    method: 'POST',
    url: '/api/webhooks/payments',
    headers: { 'content-type': 'application/json', 'x-signature': `t=${t},v1=${v1}` },
    payload: raw,
  };
}

/** The amount stored in the payment intent (what an honest provider reports). */
export async function amountOf(db: Db, paymentId: string): Promise<number> {
  const { rows } = await db.query<{ amount_cents: number }>('SELECT amount_cents FROM payments WHERE id = $1', [paymentId]);
  return rows[0]!.amount_cents;
}
