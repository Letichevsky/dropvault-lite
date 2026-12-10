import { useCheckout } from '../api/store';
import { errorMessage } from '../ui/errors';

/**
 * Starts (or resumes) paying for a reservation and leaves for the provider's signed pay page.
 * Coming back proves nothing by itself: a purchase counts only when the webhook confirms it.
 * One component for the reservation page, the offer card and My purchases.
 */
export function PayButton({
  reservationId,
  label = 'Pay now',
  pendingLabel = 'Opening…',
  accessibleLabel,
  className,
  errorClassName = 'text-sm',
}: {
  reservationId: string;
  label?: string;
  pendingLabel?: string;
  /** A longer name for screen readers where the visible label is short (cards, lists). */
  accessibleLabel?: string;
  className: string;
  errorClassName?: string;
}) {
  const checkout = useCheckout();

  async function pay() {
    try {
      const { payUrl } = await checkout.mutateAsync(reservationId);
      window.location.assign(payUrl);
    } catch {
      // shown below from checkout.error
    }
  }

  return (
    <>
      <button type="button" onClick={pay} disabled={checkout.isPending} aria-label={accessibleLabel} className={className}>
        {checkout.isPending ? pendingLabel : label}
      </button>
      {checkout.isError && (
        <p role="alert" className={`text-danger-400 ${errorClassName}`}>
          {errorMessage(checkout.error)}
        </p>
      )}
    </>
  );
}
