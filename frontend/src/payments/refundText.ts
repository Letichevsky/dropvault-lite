/*
 * One wording for an order marked refund_required. The state has two causes, and the order
 * does not record which: the payment arrived after the reservation had expired and either
 * the units had been sold in the meantime, or taking them again would have put the player
 * over the per-player limit. The text is true in both cases.
 */
export const REFUND_TITLE = 'Paid, but no units for this payment';
export const REFUND_TEXT =
  'Your payment arrived after your reservation had expired, and the units could not be given to you: ' +
  'they had been sold in the meantime, or they would have taken you over the limit of 3 units per drop. ' +
  'You get no items for it, and a refund is due. It is listed in My purchases as “refund required”.';
export const REFUND_SHORT =
  'Paid after the reservation expired, and the units were sold or over your limit of 3 per drop: a refund is due.';
