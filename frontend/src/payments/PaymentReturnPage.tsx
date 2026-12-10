import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { PAYMENT_POLL_FOR_MS, usePayment } from '../api/store';
import { errorMessage } from '../ui/errors';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function Panel({ tone, title, children }: { tone: 'info' | 'ok' | 'warn' | 'error'; title: string; children?: React.ReactNode }) {
  const styles = {
    info: 'border-accent-500/40 bg-accent-500/10',
    ok: 'border-ok-400/40 bg-ok-400/10',
    warn: 'border-warn-400/40 bg-warn-400/10',
    error: 'border-danger-400/40 bg-danger-400/10',
  } as const;
  return (
    <div className={`flex flex-col gap-3 rounded-xl border p-6 ${styles[tone]}`}>
      <h1 className="text-xl font-bold">{title}</h1>
      {children}
    </div>
  );
}

function PaymentStatus({ paymentId, reported }: { paymentId: string; reported: string | null }) {
  const payment = usePayment(paymentId);
  const [waitedTooLong, setWaitedTooLong] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setWaitedTooLong(true), PAYMENT_POLL_FOR_MS);
    return () => clearTimeout(t);
  }, []);

  if (payment.isError) {
    return (
      <Panel tone="error" title="We could not load this payment">
        <p>{errorMessage(payment.error)}</p>
      </Panel>
    );
  }
  const p = payment.data;

  if (p?.order?.status === 'confirmed') {
    return (
      <Panel tone="ok" title="Purchase confirmed">
        <p>The payment provider confirmed your payment. It is in My purchases.</p>
        <Link to="/purchases" className="text-accent-400 underline">
          See My purchases
        </Link>
      </Panel>
    );
  }
  if (p?.order?.status === 'refund_required') {
    return (
      <Panel tone="warn" title="Paid, but the drop sold out">
        <p>
          Your payment arrived after your reservation had expired, and the units had been sold in the meantime. You get no
          items for it, and a refund is due. It is listed in My purchases as “refund required”.
        </p>
        <Link to="/purchases" className="text-accent-400 underline">
          See My purchases
        </Link>
      </Panel>
    );
  }
  if (p?.status === 'failed') {
    return (
      <Panel tone="warn" title="Payment declined">
        <p>Nothing was charged. If your reservation is still running, you can try again.</p>
        <Link to={`/reservations/${p.reservationId}`} className="text-accent-400 underline">
          Back to your reservation
        </Link>
      </Panel>
    );
  }
  return (
    <Panel tone="info" title="Waiting for confirmation">
      <p>
        {waitedTooLong
          ? 'This is taking longer than usual. You can leave this page: the purchase appears in My purchases once the payment provider confirms it.'
          : 'We are waiting for the payment provider to confirm your payment. This page updates by itself.'}
      </p>
      {reported && (
        <p className="text-sm text-ink-400">
          The payment page reported “{reported}”. Only the provider’s confirmation to the store counts.
        </p>
      )}
      {p && (
        <Link to={`/reservations/${p.reservationId}`} className="text-sm text-accent-400 underline">
          Back to your reservation
        </Link>
      )}
    </Panel>
  );
}

/**
 * Where the provider sends the browser back after paying. The redirect proves nothing: this
 * page waits for the status set by the provider's webhook (live event, polling as fallback).
 */
export function PaymentReturnPage() {
  const [params] = useSearchParams();
  const paymentId = params.get('payment_id') ?? '';
  const reported = params.get('redirect_status');
  return (
    <section role="status" aria-live="polite" className="mx-auto mt-8 max-w-lg">
      {UUID_RE.test(paymentId) ? (
        <PaymentStatus paymentId={paymentId} reported={reported === 'succeeded' || reported === 'failed' ? reported : null} />
      ) : (
        <Panel tone="error" title="Unknown payment">
          <p>This link does not point to a payment.</p>
        </Panel>
      )}
    </section>
  );
}
