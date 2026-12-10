export type ReservationErrorCode =
  | 'INVALID_QUANTITY'
  | 'OFFER_NOT_FOUND'
  | 'NOT_OPEN'
  | 'SOLD_OUT'
  | 'ALREADY_RESERVED';

/** Expected business outcome of a reserve attempt; the HTTP layer maps it to 4xx. */
export class ReservationError extends Error {
  constructor(
    readonly code: ReservationErrorCode,
    /** For ALREADY_RESERVED: the player's active reservation, so the client can link to it. */
    readonly reservationId?: string,
  ) {
    super(code);
    this.name = 'ReservationError';
  }
}
