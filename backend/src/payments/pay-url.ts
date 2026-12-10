import type { Checkout } from './checkout.js';

/**
 * URL of the provider's pay page for a checkout. The provider gets the amount and a
 * description for display, and where to send the browser back. The return URL is on the
 * store's own origin, and the provider only accepts allow-listed origins.
 * Values go through URLSearchParams, so names with spaces or symbols are encoded safely.
 */
export function buildPayUrl(providerPublicUrl: string, appOrigin: string, checkout: Checkout): string {
  const url = new URL(`${providerPublicUrl}/pay/${checkout.paymentId}`);
  url.searchParams.set('amount_cents', String(checkout.amountCents));
  url.searchParams.set('description', `${checkout.offerName} x${checkout.quantity}`);
  url.searchParams.set('return_url', `${appOrigin}/checkout/return`);
  return url.toString();
}
