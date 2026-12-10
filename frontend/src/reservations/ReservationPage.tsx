import { Link, useParams } from 'react-router';
import { ApiError } from '../api/client';
import type { ReservationView } from '../api/schemas';
import { useReservation } from '../api/store';
import { formatDuration, useHasPassed, useSecondsLeft } from '../lib/ticker';
import { errorMessage } from '../ui/errors';
import { REFUND_TEXT } from '../payments/refundText';
import { PayButton } from './PayButton';

/** Large countdown; digits hidden from screen readers (they get the static deadline). */
function TimeLeft({ expiresAt }: { expiresAt: Date }) {
  const left = useSecondsLeft(expiresAt);
  return (
    <div className="flex flex-col items-center gap-1">
      <span className="text-sm text-ink-300">Time left to pay</span>
      <span aria-hidden="true" className={`text-5xl font-bold tabular-nums ${left <= 60 ? 'text-warn-400' : ''}`}>
        {formatDuration(left)}
      </span>
      <span className="sr-only">
        Pay before {new Intl.DateTimeFormat(undefined, { timeStyle: 'short' }).format(expiresAt)}
      </span>
    </div>
  );
}

function Notice({ tone, children }: { tone: 'info' | 'ok' | 'warn' | 'error'; children: React.ReactNode }) {
  const styles = {
    info: 'border-accent-500/40 bg-accent-500/10',
    ok: 'border-ok-400/40 bg-ok-400/10',
    warn: 'border-warn-400/40 bg-warn-400/10',
    error: 'border-danger-400/40 bg-danger-400/10',
  } as const;
  return (
    <div role="status" className={`rounded-xl border p-4 text-sm ${styles[tone]}`}>
      {children}
    </div>
  );
}

function ActiveReservation({ r }: { r: ReservationView }) {
  const payment = r.payment;
  const label = !payment ? 'Pay now' : payment.status === 'failed' ? 'Try paying again' : 'Open the payment page again';

  return (
    <div className="flex flex-col gap-6">
      <TimeLeft expiresAt={r.expiresAt} />
      {!payment && <Notice tone="info">The units are held for you. Pay before the timer ends.</Notice>}
      {payment?.status === 'pending' && (
        <Notice tone="info">Waiting for the payment. If you closed the payment page, you can open it again.</Notice>
      )}
      {payment?.status === 'failed' && (
        <Notice tone="warn">The payment was declined. You can try again until the timer ends.</Notice>
      )}
      {payment?.status === 'succeeded' && <Notice tone="ok">Payment received. Confirming your purchase…</Notice>}
      {payment?.status !== 'succeeded' && (
        <PayButton
          reservationId={r.id}
          label={label}
          pendingLabel="Opening the payment page…"
          className="h-12 rounded-lg bg-accent-500 font-semibold text-ink-950 hover:bg-accent-400 disabled:opacity-50"
        />
      )}
    </div>
  );
}

export function ReservationPage() {
  const { id = '' } = useParams();
  const reservation = useReservation(id);
  const r = reservation.data;
  // Flips once when the window ends, even before the server's sweeper runs.
  const expiredByTime = useHasPassed(r?.expiresAt ?? new Date(8.64e15));

  if (reservation.isPending) {
    return (
      <div aria-hidden="true" className="mx-auto mt-8 flex max-w-md flex-col gap-4">
        <div className="h-8 w-2/3 animate-pulse rounded bg-ink-700" />
        <div className="h-24 animate-pulse rounded-xl bg-ink-800" />
        <div className="h-12 animate-pulse rounded-lg bg-ink-800" />
      </div>
    );
  }
  if (reservation.isError || !r) {
    const notFound = reservation.error instanceof ApiError && reservation.error.status === 404;
    return (
      <div className="mx-auto mt-8 max-w-md">
        <Notice tone="error">{notFound ? 'This reservation was not found.' : errorMessage(reservation.error)}</Notice>
        <Link to="/offers" className="mt-4 inline-block text-accent-400 underline">
          Back to the drops
        </Link>
      </div>
    );
  }

  const expired = r.status === 'expired' || (r.status === 'active' && expiredByTime);

  return (
    <section aria-labelledby="reservation-title" className="mx-auto mt-8 flex max-w-md flex-col gap-6">
      <div>
        <p className="text-sm text-ink-400">Your reservation</p>
        <h1 id="reservation-title" className="text-2xl font-bold">
          {r.offerName}
        </h1>
        <p className="text-ink-300">
          {r.quantity} {r.quantity === 1 ? 'unit' : 'units'}
        </p>
      </div>

      {/* The outcome comes from the order: a payment that arrives after the window can still
          confirm one (units still free) while the reservation itself stays expired. */}
      {r.status === 'completed' || r.order?.status === 'confirmed' ? (
        <>
          <Notice tone="ok">Paid. Your purchase is confirmed.</Notice>
          <Link to="/purchases" className="text-accent-400 underline">
            See My purchases
          </Link>
        </>
      ) : r.order?.status === 'refund_required' ? (
        <>
          <Notice tone="warn">{REFUND_TEXT}</Notice>
          <Link to="/purchases" className="text-accent-400 underline">
            See My purchases
          </Link>
        </>
      ) : expired ? (
        <>
          <Notice tone="warn">
            The reservation expired. The units went back to stock for everyone.
            {r.payment?.status === 'pending' &&
              ' If a payment still arrives, we take the units again if any are left and they fit your limit of 3 per drop; otherwise it is refunded.'}
          </Notice>
          <Link to="/offers" className="text-accent-400 underline">
            Back to the drops
          </Link>
        </>
      ) : (
        <ActiveReservation r={r} />
      )}
    </section>
  );
}
