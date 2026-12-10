import { useCallback } from 'react';
import { Link } from 'react-router';
import type { ActiveReservation, Purchase } from '../api/schemas';
import { usePurchases } from '../api/store';
import { useInfiniteScroll } from '../offers/useInfiniteScroll';
import { PayButton } from '../reservations/PayButton';
import { useActiveReservations } from '../reservations/myReservations';
import { Countdown } from '../ui/Countdown';
import { errorMessage, formatCoins, formatPrice } from '../ui/errors';

const timeFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const ROW = 'flex h-24 items-center gap-4 rounded-xl border border-ink-700 bg-ink-900 p-3';

/** The item's picture, or its number of coins for a coin pack. */
function Thumb({ imageUrl, coins }: { imageUrl: string | null; coins: number | null }) {
  return (
    <div className="flex h-full aspect-[16/10] shrink-0 items-center justify-center overflow-hidden rounded-lg bg-ink-800">
      {imageUrl ? (
        <img src={imageUrl} alt="" loading="lazy" className="h-full w-full object-cover" />
      ) : (
        <span className="text-xs font-bold text-gold-400">{coins ? formatCoins(coins) : ''}</span>
      )}
    </div>
  );
}

function ReservationRow({ r }: { r: ActiveReservation }) {
  return (
    <li className={ROW}>
      <Thumb imageUrl={r.imageUrl} coins={r.coins} />
      <div className="min-w-0 flex-1">
        <p className="truncate font-semibold">{r.offerName}</p>
        <p className="text-sm text-ink-400">
          {r.gameName} · {r.quantity} × · {formatPrice(r.amountCents)}
        </p>
        <p className="text-xs text-ink-300">
          Ends in <Countdown target={r.expiresAt} label="Pay before" className="font-semibold text-ink-100" />
        </p>
      </div>
      <div className="relative shrink-0">
        <PayButton
          reservationId={r.id}
          label="Pay"
          accessibleLabel={`Pay for ${r.quantity} of ${r.offerName}`}
          className="h-10 rounded-lg bg-accent-500 px-4 text-sm font-semibold text-ink-950 hover:bg-accent-400 disabled:opacity-50"
          errorClassName="absolute right-0 top-full mt-1 w-48 text-right text-xs"
        />
      </div>
    </li>
  );
}

/** Units held for me right now. Ended ones leave by themselves; hidden when there are none. */
function ActiveReservations() {
  const reservations = useActiveReservations();
  if (reservations.length === 0) return null;
  return (
    <section aria-labelledby="active-reservations-title" className="flex flex-col gap-3">
      <h2 id="active-reservations-title" className="text-lg font-semibold">
        Active reservations
      </h2>
      <ul className="flex flex-col gap-3">
        {reservations.map((r) => (
          <ReservationRow key={r.id} r={r} />
        ))}
      </ul>
    </section>
  );
}

function PurchaseRow({ p }: { p: Purchase }) {
  return (
    <li className={ROW}>
      <Thumb imageUrl={p.imageUrl} coins={p.coins} />
      <div className="min-w-0 flex-1">
        <p className="truncate font-semibold">{p.offerName}</p>
        <p className="text-sm text-ink-400">
          {p.gameName} · {p.quantity} × · {formatPrice(p.amountCents)}
        </p>
        <p className="text-xs text-ink-400">
          <time dateTime={p.purchasedAt.toISOString()}>{timeFormat.format(p.purchasedAt)}</time>
        </p>
      </div>
      {p.status === 'confirmed' ? (
        <span className="rounded-full bg-ok-400/15 px-3 py-1 text-xs font-semibold text-ok-400">Confirmed</span>
      ) : (
        <span
          className="rounded-full bg-warn-400/15 px-3 py-1 text-xs font-semibold text-warn-400"
          title="Paid after the reservation expired and the units were sold: a refund is due."
        >
          Refund required
        </span>
      )}
    </li>
  );
}

function RowSkeleton() {
  return <li aria-hidden="true" className={`${ROW} animate-pulse`} />;
}

export function PurchasesPage() {
  const purchases = usePurchases();
  const { hasNextPage, isFetchingNextPage, fetchNextPage, isError } = purchases;
  const loadMore = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage && !isError) void fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, isError, fetchNextPage]);
  const sentinel = useInfiniteScroll(loadMore, Boolean(hasNextPage));
  const items = purchases.data?.pages.flatMap((page) => page.purchases);

  return (
    <section aria-labelledby="purchases-title" className="mx-auto flex max-w-3xl flex-col gap-6">
      <h1 id="purchases-title" className="text-2xl font-bold">
        My purchases
      </h1>
      <ActiveReservations />
      {purchases.isError && !items?.length ? (
        <p role="alert" className="text-danger-400">
          {errorMessage(purchases.error)}{' '}
          <button type="button" onClick={() => void purchases.refetch()} className="underline">
            Try again
          </button>
        </p>
      ) : items && items.length === 0 ? (
        <p className="rounded-xl border border-ink-700 p-8 text-center text-ink-300">
          No purchases yet.{' '}
          <Link to="/offers" className="text-accent-400 underline">
            Browse the drops
          </Link>
        </p>
      ) : (
        <ul className="flex flex-col gap-3" aria-busy={purchases.isPending || isFetchingNextPage}>
          {items ? items.map((p) => <PurchaseRow key={p.id} p={p} />) : Array.from({ length: 4 }, (_, i) => <RowSkeleton key={i} />)}
          {isFetchingNextPage && Array.from({ length: 2 }, (_, i) => <RowSkeleton key={`n${i}`} />)}
        </ul>
      )}
      <div ref={sentinel} aria-hidden="true" className="h-px" />
    </section>
  );
}
