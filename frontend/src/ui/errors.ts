import { ApiError } from '../api/client';

/** Player-facing text for every error the store can show, by API error code. */
const MESSAGES: Record<string, string> = {
  SOLD_OUT: 'Sold out: someone was faster.',
  NOT_OPEN: 'This drop is not open yet.',
  ALREADY_RESERVED: 'You already hold this drop.',
  LIMIT_REACHED: 'You can own at most 3 units of one drop.',
  INVALID_QUANTITY: 'Choose 1 to 3 units.',
  OFFER_NOT_FOUND: 'This drop no longer exists.',
  RESERVATION_NOT_FOUND: 'This reservation was not found.',
  RESERVATION_EXPIRED: 'Your reservation expired. The units went back to stock.',
  ALREADY_PAID: 'This reservation is already paid.',
  NOT_FOUND: 'Not found.',
  UNAUTHENTICATED: 'Please log in first.',
  CROSS_SITE_REQUEST_REJECTED: 'The request was blocked. Reload the page and try again.',
  NETWORK: 'Cannot reach the store. Check your connection and try again.',
};

export function errorMessage(err: unknown): string {
  if (err instanceof ApiError && err.code === 'LIMIT_REACHED' && err.details.remaining !== undefined) {
    const left = err.details.remaining;
    return left > 0
      ? `You can own at most 3 units of one drop: ${left} more for you.`
      : 'You already own the most you can of this drop (3 units).';
  }
  if (err instanceof ApiError) return MESSAGES[err.code] ?? 'Something went wrong. Please try again.';
  return 'Something went wrong. Please try again.';
}

export function isUnauthenticated(err: unknown): boolean {
  return err instanceof ApiError && err.status === 401;
}

const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
export const formatPrice = (cents: number) => money.format(cents / 100);
export const formatCoins = (n: number) => new Intl.NumberFormat('en-US').format(n);
