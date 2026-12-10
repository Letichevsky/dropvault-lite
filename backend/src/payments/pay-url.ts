import type { Checkout } from './checkout.js';
import { signPayLink } from './signing.js';

/**
 * Signed URL of the provider's pay page for a checkout.
 *
 * The browser carries the link, so it can see every parameter, but it cannot change any of
 * them: the payment id, amount, description, return URL and expiry are covered by an
 * HMAC-SHA256 signature with the secret shared with the provider, which refuses a link whose
 * signature does not match or whose expiry has passed. The provider then charges exactly
 * this amount and reports it in the signed webhook, where the store checks it again.
 */
export function buildPayUrl(
  opts: { providerPublicUrl: string; appOrigin: string; secret: string; linkTtlMinutes: number; now: Date },
  checkout: Checkout,
): string {
  const params = {
    paymentId: checkout.paymentId,
    amountCents: checkout.amountCents,
    description: `${checkout.offerName} x${checkout.quantity}`,
    returnUrl: `${opts.appOrigin}/checkout/return`,
    expires: Math.floor(opts.now.getTime() / 1000) + opts.linkTtlMinutes * 60,
  };
  const url = new URL(`${opts.providerPublicUrl}/pay/${params.paymentId}`);
  url.searchParams.set('amount_cents', String(params.amountCents));
  url.searchParams.set('description', params.description);
  url.searchParams.set('return_url', params.returnUrl);
  url.searchParams.set('expires', String(params.expires));
  url.searchParams.set('sig', signPayLink(opts.secret, params));
  return url.toString();
}
