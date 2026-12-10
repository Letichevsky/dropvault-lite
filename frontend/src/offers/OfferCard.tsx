import { memo, useId, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { ApiError } from '../api/client';
import { useMe } from '../api/queries';
import type { ActiveReservation, Category, Game, Offer } from '../api/schemas';
import { useReserve } from '../api/store';
import { useHasPassed } from '../lib/ticker';
import { useLiveStock } from '../live/stockStore';
import { PayButton } from '../reservations/PayButton';
import { useMyStake } from '../reservations/myReservations';
import { Countdown } from '../ui/Countdown';
import { errorMessage, formatPrice } from '../ui/errors';
import { BonusBadge, CoinFan } from './CoinFan';
import { HighlightedName } from './HighlightedName';

const CATEGORY_LABEL: Record<Category, string> = {
  currency_pack: 'Coin pack',
  skin: 'Car',
  bundle: 'Bundle',
};

/*
 * Layout shared by the card and its skeleton, so nothing moves when data arrives: a fixed
 * 16:10 media box and fixed-height rows.
 */
const CARD = 'flex h-full flex-col overflow-hidden rounded-xl border border-ink-700 bg-ink-900';
const MEDIA = 'relative aspect-[16/10] overflow-hidden bg-ink-800';
const BODY = 'flex flex-1 flex-col gap-2 p-4';
const ACTION = 'mt-auto flex h-11 items-center gap-2';

export function OfferCardSkeleton() {
  return (
    <div className={CARD} aria-hidden="true" data-testid="offer-skeleton">
      <div className={`${MEDIA} animate-pulse`} />
      <div className={BODY}>
        <div className="h-6 w-3/4 animate-pulse rounded bg-ink-700" />
        <div className="h-5 w-1/2 animate-pulse rounded bg-ink-800" />
        <div className="h-9 animate-pulse rounded bg-ink-800" />
        <div className={`${ACTION} animate-pulse rounded bg-ink-800`} />
      </div>
    </div>
  );
}

/** Free stock, live. Only this small part re-renders on a stock event for this offer. */
function StockMeter({ offer, listAt }: { offer: Offer; listAt: number }) {
  const available = useLiveStock(offer.id, { available: offer.available, at: listAt });
  const share = offer.stock > 0 ? Math.round((available / offer.stock) * 100) : 0;
  return (
    <div className="flex h-9 flex-col justify-center gap-1.5">
      <p className="text-sm text-ink-300">
        {available > 0 ? (
          <>
            <span className="font-semibold text-ink-100 tabular-nums">{available}</span> of{' '}
            <span className="tabular-nums">{offer.stock}</span> left
          </>
        ) : (
          <span className="font-semibold text-danger-400">Sold out</span>
        )}
      </p>
      <div aria-hidden="true" className="h-1.5 overflow-hidden rounded-full bg-ink-700">
        <div
          className={`h-full rounded-full ${share > 20 ? 'bg-accent-500' : 'bg-warn-400'}`}
          style={{ width: `${share}%` }}
        />
      </div>
    </div>
  );
}

/**
 * The login link with a way back to this exact list. It is the only part of a card that
 * depends on the URL, so it alone subscribes to the location: a filter change re-renders this
 * small link, not the card or its live parts.
 */
function LoginToReserve() {
  const location = useLocation();
  return (
    <Link
      to={`/login?next=${encodeURIComponent(location.pathname + location.search)}`}
      className="rounded-lg border border-accent-500 px-3 py-2 text-sm font-semibold text-accent-400 hover:bg-accent-500/10"
    >
      Log in to reserve
    </Link>
  );
}

/**
 * My reservation of this offer, in place of the Reserve button: how many units, the time
 * left, and Pay now. When the window ends it gives way to `children` (the Reserve control)
 * at that second; a payment re-fetches the list and the card follows.
 */
function HeldReservation({ held, offerName, children }: { held: ActiveReservation; offerName: string; children: ReactNode }) {
  const ended = useHasPassed(held.expiresAt);
  if (ended) return children;
  return (
    <div className="flex w-full items-center gap-2">
      <div className="flex min-w-0 flex-1 flex-col text-xs leading-tight">
        <span className="truncate font-semibold whitespace-nowrap text-accent-400">Your reservation: {held.quantity}</span>
        <span className="whitespace-nowrap text-ink-300">
          Ends in <Countdown target={held.expiresAt} label="Pay before" className="font-semibold text-ink-100" />
        </span>
      </div>
      <div className="relative shrink-0">
        <PayButton
          reservationId={held.id}
          accessibleLabel={`Pay now for ${held.quantity} of ${offerName}`}
          className="h-10 rounded-lg bg-accent-500 px-3 text-sm font-semibold text-ink-950 hover:bg-accent-400 disabled:opacity-50"
          errorClassName="absolute right-0 top-full mt-1 w-48 text-right text-xs"
        />
      </div>
    </div>
  );
}

/** The action row: my reservation if I hold one, otherwise Reserve within stock and my limit. */
function CardAction({ offer, listAt }: { offer: Offer; listAt: number }) {
  const stake = useMyStake(offer.id);
  const reserve = <ReserveControl offer={offer} listAt={listAt} owned={stake.owned} maxUnits={stake.maxUnits} />;
  return stake.held ? (
    <HeldReservation held={stake.held} offerName={offer.name}>
      {reserve}
    </HeldReservation>
  ) : (
    reserve
  );
}

function ReserveControl({
  offer,
  listAt,
  owned,
  maxUnits,
}: {
  offer: Offer;
  listAt: number;
  owned: number;
  maxUnits: number;
}) {
  const me = useMe();
  const navigate = useNavigate();
  const reserve = useReserve();
  const available = useLiveStock(offer.id, { available: offer.available, at: listAt });
  const [quantity, setQuantity] = useState(1);
  const [error, setError] = useState<{ text: string; reservationId?: string } | null>(null);
  const quantityId = useId();
  // Within free stock and my per-player limit (units I already own count).
  const leftForMe = Math.max(0, maxUnits - owned);
  const max = Math.min(3, available, leftForMe);

  if (available <= 0) {
    return <span className="text-sm font-semibold text-danger-400">Sold out</span>;
  }
  if (!me.data) return <LoginToReserve />;
  if (leftForMe === 0) {
    return <span className="text-sm text-ink-300">You own the maximum of this drop ({maxUnits}).</span>;
  }

  async function onReserve() {
    setError(null);
    try {
      const { reservation } = await reserve.mutateAsync({ offerId: offer.id, quantity: Math.min(quantity, max) });
      navigate(`/reservations/${reservation.id}`);
    } catch (err) {
      setError({
        text: errorMessage(err),
        reservationId: err instanceof ApiError ? err.details.reservationId : undefined,
      });
    }
  }

  return (
    <div className="flex w-full flex-col gap-1">
      <div className="flex items-center gap-2">
        <label htmlFor={quantityId} className="sr-only">
          Quantity of {offer.name}
        </label>
        <select
          id={quantityId}
          value={Math.min(quantity, max)}
          onChange={(e) => setQuantity(Number(e.target.value))}
          className="select-field h-10 rounded-lg border border-ink-600 bg-ink-800 pl-3 text-sm"
        >
          {Array.from({ length: max }, (_, i) => i + 1).map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={onReserve}
          disabled={reserve.isPending}
          aria-label={`Reserve ${Math.min(quantity, max)} of ${offer.name}`}
          className="h-10 flex-1 rounded-lg bg-accent-500 px-3 text-sm font-semibold text-ink-950 hover:bg-accent-400 disabled:opacity-50"
        >
          {reserve.isPending ? 'Reserving…' : 'Reserve'}
        </button>
      </div>
      {error && (
        <p role="alert" className="text-xs text-danger-400">
          {error.text}{' '}
          {error.reservationId && (
            <Link to={`/reservations/${error.reservationId}`} className="underline">
              Go to your reservation
            </Link>
          )}
        </p>
      )}
    </div>
  );
}

function Media({ offer, game }: { offer: Offer; game: Game | undefined }) {
  if (offer.category === 'currency_pack') {
    return (
      <>
        {game && (
          <img src={game.backdropUrl} alt="" loading="lazy" decoding="async" className="absolute inset-0 h-full w-full object-cover" />
        )}
        {game && offer.coins !== null && (
          <div className="absolute inset-0 flex items-center justify-center pt-4">
            <CoinFan coinUrl={game.coinUrl} coins={offer.coins} />
          </div>
        )}
      </>
    );
  }
  return offer.imageUrl ? (
    <img
      src={offer.imageUrl}
      alt=""
      width={1024}
      height={640}
      loading="lazy"
      decoding="async"
      className="absolute inset-0 h-full w-full object-cover"
    />
  ) : null;
}

/**
 * One offer. Memoised: list updates (new pages) do not re-render existing cards, and live
 * stock events re-render only the StockMeter/ReserveControl of the affected offer.
 */
export const OfferCard = memo(function OfferCard({
  offer,
  game,
  listAt,
  highlight = '',
}: {
  offer: Offer;
  game: Game | undefined;
  /** Server time of the list page this offer came from (for the freshest-reading rule). */
  listAt: number;
  /** Search text to mark in the name (exact matches only). */
  highlight?: string;
}) {
  const titleId = useId();
  // Flips once, exactly when the drop opens (shared ticker, no per-card timer).
  const open = useHasPassed(offer.opensAt);

  return (
    <article aria-labelledby={titleId} className={CARD}>
      <div className={MEDIA}>
        <Media offer={offer} game={game} />
        {/* Which game this is: its logo (or name), never its coin. */}
        <span className="absolute left-3 top-3 flex h-8 items-center rounded-md bg-ink-950/75 px-2 backdrop-blur">
          {game ? (
            <img src={game.logoUrl} alt={game.name} className="h-6 w-auto" />
          ) : (
            <span className="text-xs font-semibold">{offer.gameName}</span>
          )}
        </span>
        {offer.category === 'bundle' && offer.coins !== null && game && (
          <span className="absolute bottom-3 right-3">
            <BonusBadge coinUrl={game.coinUrl} coins={offer.coins} />
          </span>
        )}
        {!open && (
          <span className="absolute right-3 top-3 rounded-md bg-warn-400 px-2 py-1 text-xs font-bold uppercase tracking-wide text-ink-950">
            Upcoming
          </span>
        )}
      </div>
      <div className={BODY}>
        <h3 id={titleId} className="h-6 truncate font-semibold" title={offer.name}>
          <HighlightedName name={offer.name} query={highlight} />
        </h3>
        <p className="h-5 text-sm text-ink-400">
          {CATEGORY_LABEL[offer.category]} · <span className="text-ink-100">{formatPrice(offer.priceCents)}</span>
        </p>
        <StockMeter offer={offer} listAt={listAt} />
        <div className={ACTION}>
          {open ? (
            <CardAction offer={offer} listAt={listAt} />
          ) : (
            <p className="text-sm text-ink-300">
              Opens in <Countdown target={offer.opensAt} label="Opens at" className="font-semibold text-ink-100" />
            </p>
          )}
        </div>
      </div>
    </article>
  );
});
