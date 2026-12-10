export type CheckoutErrorCode = 'RESERVATION_NOT_FOUND' | 'RESERVATION_EXPIRED' | 'ALREADY_PAID';

/** Expected outcome of a checkout attempt; the HTTP layer maps it to 4xx. */
export class CheckoutError extends Error {
  constructor(readonly code: CheckoutErrorCode) {
    super(code);
    this.name = 'CheckoutError';
  }
}
