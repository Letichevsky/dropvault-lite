import { useCallback, useId, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router';
import { ApiError } from '../api/client';
import { useGames } from '../api/queries';
import type { Category } from '../api/schemas';
import { serverNow } from '../lib/serverClock';
import { useInfiniteScroll } from '../offers/useInfiniteScroll';
import { errorMessage, formatPrice } from '../ui/errors';
import { useAdminImages, useAdminOrders, useCreateDrop } from './api';
import {
  coinsRequired,
  serverFieldToForm,
  usesCoins,
  usesImage,
  validateDrop,
  type DropFieldErrors,
  type DropFormValues,
} from './dropForm';

const input = 'h-10 w-full rounded-lg border border-ink-600 bg-ink-900 px-3 text-sm text-ink-100';
const timeFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** "YYYY-MM-DDTHH:mm" in local time, as a datetime-local input expects. */
function localInputValue(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const emptyForm = (): DropFormValues => ({
  gameId: '',
  name: '',
  category: 'skin',
  price: '',
  stock: '',
  // Ten minutes from now (server time), so a new drop opens soon by default.
  opensAt: localInputValue(serverNow() + 10 * 60_000),
  imageUrl: '',
  coins: '',
});

function Field({
  id,
  label,
  error,
  hint,
  children,
}: {
  id: string;
  label: string;
  error?: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      {children}
      {hint && (
        <p id={`${id}-hint`} className="text-xs text-ink-400">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} className="text-xs text-danger-400">
          {error}
        </p>
      )}
    </div>
  );
}

const describedBy = (id: string, error?: string, hint?: string) =>
  [hint ? `${id}-hint` : '', error ? `${id}-error` : ''].filter(Boolean).join(' ') || undefined;

function CreateDropForm() {
  const games = useGames();
  const images = useAdminImages();
  const create = useCreateDrop();
  const [values, setValues] = useState<DropFormValues>(emptyForm);
  const [errors, setErrors] = useState<DropFieldErrors>({});
  const [created, setCreated] = useState<{ id: string; name: string } | null>(null);
  // Server messages for fields this category does not show, so none is lost.
  const [formErrors, setFormErrors] = useState<string[]>([]);
  const ids = {
    game: useId(),
    name: useId(),
    price: useId(),
    stock: useId(),
    opensAt: useId(),
    coins: useId(),
    image: useId(),
  };

  const set = <K extends keyof DropFormValues>(key: K, value: DropFormValues[K]) => {
    setValues((v) => ({ ...v, [key]: value }));
    setErrors((e) => ({ ...e, [key]: undefined }));
  };
  const gameImages = useMemo(
    () => images.data?.find((g) => g.gameId === values.gameId)?.images ?? [],
    [images.data, values.gameId],
  );

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setCreated(null);
    setFormErrors([]);
    const result = validateDrop(values);
    if (!result.ok) {
      setErrors(result.errors);
      return;
    }
    try {
      const { offer } = await create.mutateAsync(result.payload);
      setCreated(offer);
      setValues(emptyForm());
      setErrors({});
    } catch (err) {
      const issues = err instanceof ApiError ? (err.details.issues ?? []) : [];
      const mapped: DropFieldErrors = {};
      const other: string[] = [];
      for (const i of issues) {
        const field = serverFieldToForm(i.field);
        const shown =
          field !== null &&
          (field !== 'imageUrl' || usesImage(values.category)) &&
          (field !== 'coins' || usesCoins(values.category));
        if (shown) mapped[field] ??= i.message;
        else other.push(i.message);
      }
      setErrors(mapped);
      setFormErrors(other);
    }
  }

  const category = values.category;
  return (
    <section aria-labelledby="create-title" className="rounded-xl border border-ink-700 bg-ink-900 p-5">
      <h2 id="create-title" className="mb-4 text-lg font-semibold">
        Create a drop
      </h2>
      <form noValidate onSubmit={onSubmit} className="grid gap-4 md:grid-cols-2">
        <Field id={ids.game} label="Game" error={errors.gameId}>
          <select
            id={ids.game}
            value={values.gameId}
            onChange={(e) => {
              set('gameId', e.target.value);
              set('imageUrl', ''); // images belong to a game
            }}
            aria-invalid={errors.gameId ? true : undefined}
            aria-describedby={describedBy(ids.game, errors.gameId)}
            className={`${input} select-field`}
          >
            <option value="">Choose a game</option>
            {(games.data ?? []).map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
        </Field>

        <Field id={ids.name} label="Name" error={errors.name} hint="Make, model and generation, e.g. BMW M3 E46.">
          <input
            id={ids.name}
            value={values.name}
            onChange={(e) => set('name', e.target.value)}
            maxLength={80}
            aria-invalid={errors.name ? true : undefined}
            aria-describedby={describedBy(ids.name, errors.name, 'hint')}
            className={input}
          />
        </Field>

        <fieldset className="flex flex-col gap-1.5 md:col-span-2">
          <legend className="mb-1.5 text-sm font-medium">Category</legend>
          <div className="flex flex-wrap gap-2">
            {(
              [
                ['skin', 'Car'],
                ['bundle', 'Bundle'],
                ['currency_pack', 'Coin pack'],
              ] as Array<[Category, string]>
            ).map(([value, label]) => (
              <label
                key={value}
                className={`cursor-pointer rounded-full border px-3 py-1.5 text-sm has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent-400 ${
                  category === value ? 'border-accent-500 bg-accent-500/15' : 'border-ink-600 text-ink-300'
                }`}
              >
                <input
                  type="radio"
                  name="category"
                  value={value}
                  checked={category === value}
                  onChange={() => {
                    set('category', value);
                    if (!usesImage(value)) set('imageUrl', '');
                    if (!usesCoins(value)) set('coins', '');
                  }}
                  className="sr-only"
                />
                {label}
              </label>
            ))}
          </div>
        </fieldset>

        <Field id={ids.price} label="Price (USD)" error={errors.price} hint="For example 49.99.">
          <input
            id={ids.price}
            inputMode="decimal"
            value={values.price}
            onChange={(e) => set('price', e.target.value)}
            aria-invalid={errors.price ? true : undefined}
            aria-describedby={describedBy(ids.price, errors.price, 'hint')}
            className={input}
          />
        </Field>

        <Field id={ids.stock} label="Stock (units)" error={errors.stock}>
          <input
            id={ids.stock}
            inputMode="numeric"
            value={values.stock}
            onChange={(e) => set('stock', e.target.value)}
            aria-invalid={errors.stock ? true : undefined}
            aria-describedby={describedBy(ids.stock, errors.stock)}
            className={input}
          />
        </Field>

        <Field id={ids.opensAt} label="Opens at (your time zone)" error={errors.opensAt}>
          <input
            id={ids.opensAt}
            type="datetime-local"
            value={values.opensAt}
            onChange={(e) => set('opensAt', e.target.value)}
            aria-invalid={errors.opensAt ? true : undefined}
            aria-describedby={describedBy(ids.opensAt, errors.opensAt)}
            className={input}
          />
        </Field>

        {usesCoins(category) && (
          <Field
            id={ids.coins}
            label={coinsRequired(category) ? 'Coins in the pack' : 'Bonus coins (optional)'}
            error={errors.coins}
          >
            <input
              id={ids.coins}
              inputMode="numeric"
              value={values.coins}
              onChange={(e) => set('coins', e.target.value)}
              aria-invalid={errors.coins ? true : undefined}
              aria-describedby={describedBy(ids.coins, errors.coins)}
              className={input}
            />
          </Field>
        )}

        {usesImage(category) && (
          <fieldset className="md:col-span-2" aria-describedby={errors.imageUrl ? `${ids.image}-error` : undefined}>
            <legend className="mb-1.5 text-sm font-medium">Image</legend>
            {!values.gameId ? (
              <p className="text-sm text-ink-400">Choose a game to see its images.</p>
            ) : (
              <div className="grid max-h-80 grid-cols-2 gap-3 overflow-y-auto p-1 sm:grid-cols-3 lg:grid-cols-4">
                {gameImages.map((img) => (
                  <label
                    key={img.path}
                    className={`cursor-pointer overflow-hidden rounded-lg border-2 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent-400 ${
                      values.imageUrl === img.path ? 'border-accent-400' : 'border-transparent'
                    }`}
                  >
                    <input
                      type="radio"
                      name="image"
                      value={img.path}
                      checked={values.imageUrl === img.path}
                      onChange={() => set('imageUrl', img.path)}
                      className="sr-only"
                    />
                    <img src={img.url} alt="" loading="lazy" className="aspect-[16/10] w-full object-cover" />
                    <span className="block truncate px-2 py-1 text-xs text-ink-300">{img.usedBy}</span>
                  </label>
                ))}
              </div>
            )}
            {errors.imageUrl && (
              <p id={`${ids.image}-error`} className="mt-1 text-xs text-danger-400">
                {errors.imageUrl}
              </p>
            )}
          </fieldset>
        )}

        <div className="flex flex-wrap items-center gap-4 md:col-span-2">
          <button
            type="submit"
            disabled={create.isPending}
            className="h-11 rounded-lg bg-accent-500 px-5 font-semibold text-ink-950 hover:bg-accent-400 disabled:opacity-50"
          >
            {create.isPending ? 'Creating…' : 'Create drop'}
          </button>
          <div role="status" className="text-sm">
            {created && (
              <span className="text-ok-400">
                “{created.name}” is live in the store.{' '}
                <Link to={`/offers?q=${encodeURIComponent(created.name)}`} className="underline">
                  View it
                </Link>
              </span>
            )}
          </div>
          {formErrors.length > 0 && (
            <p role="alert" className="text-sm text-danger-400">
              {formErrors.join(' ')}
            </p>
          )}
          {create.isError && !(create.error instanceof ApiError && create.error.details.issues?.length) && (
            <p role="alert" className="text-sm text-danger-400">
              {errorMessage(create.error)}
            </p>
          )}
        </div>
      </form>
    </section>
  );
}

function OrdersTable() {
  const [onlyRefunds, setOnlyRefunds] = useState(false);
  const orders = useAdminOrders(onlyRefunds);
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = orders;
  const loadMore = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage) void fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);
  const sentinel = useInfiniteScroll(loadMore, Boolean(hasNextPage));
  const rows = orders.data?.pages.flatMap((p) => p.orders) ?? [];
  const toggleId = useId();

  return (
    <section aria-labelledby="orders-title" className="rounded-xl border border-ink-700 bg-ink-900 p-5">
      <div className="mb-4 flex flex-wrap items-center gap-4">
        <h2 id="orders-title" className="text-lg font-semibold">
          Orders
        </h2>
        <label htmlFor={toggleId} className="flex cursor-pointer items-center gap-2 text-sm text-ink-300">
          <input
            id={toggleId}
            type="checkbox"
            checked={onlyRefunds}
            onChange={(e) => setOnlyRefunds(e.target.checked)}
            className="h-4 w-4 accent-accent-500"
          />
          Only refund required
        </label>
        <button
          type="button"
          onClick={() => void orders.refetch()}
          className="ml-auto rounded-md border border-ink-600 px-3 py-1.5 text-sm hover:border-ink-400"
        >
          Refresh
        </button>
      </div>
      {orders.isError ? (
        <p role="alert" className="text-danger-400">
          {errorMessage(orders.error)}
        </p>
      ) : orders.isPending ? (
        <p className="text-ink-400">Loading orders…</p>
      ) : rows.length === 0 ? (
        <p className="text-ink-400">{onlyRefunds ? 'No orders need a refund.' : 'No orders yet.'}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[40rem] text-left text-sm">
            <caption className="sr-only">All orders, newest first</caption>
            <thead className="text-xs uppercase tracking-wide text-ink-400">
              <tr>
                <th scope="col" className="py-2 pr-4 font-medium">Player</th>
                <th scope="col" className="py-2 pr-4 font-medium">Item</th>
                <th scope="col" className="py-2 pr-4 text-right font-medium">Qty</th>
                <th scope="col" className="py-2 pr-4 text-right font-medium">Amount</th>
                <th scope="col" className="py-2 pr-4 font-medium">Time</th>
                <th scope="col" className="py-2 font-medium">Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((o) => (
                <tr
                  key={o.id}
                  data-status={o.status}
                  className={`border-t border-ink-700 ${o.status === 'refund_required' ? 'bg-warn-400/10' : ''}`}
                >
                  <td className="py-2.5 pr-4">
                    {o.playerName} <span className="text-ink-400">({o.playerUsername})</span>
                  </td>
                  <td className="py-2.5 pr-4">
                    {o.offerName} <span className="text-ink-400">· {o.gameName}</span>
                  </td>
                  <td className="py-2.5 pr-4 text-right tabular-nums">{o.quantity}</td>
                  <td className="py-2.5 pr-4 text-right tabular-nums">{formatPrice(o.amountCents)}</td>
                  <td className="py-2.5 pr-4 whitespace-nowrap">
                    <time dateTime={o.createdAt.toISOString()}>{timeFormat.format(o.createdAt)}</time>
                  </td>
                  <td className="py-2.5">
                    {o.status === 'refund_required' ? (
                      <span className="rounded-full bg-warn-400 px-2.5 py-0.5 text-xs font-bold text-ink-950">
                        Refund required
                      </span>
                    ) : (
                      <span className="rounded-full bg-ok-400/15 px-2.5 py-0.5 text-xs font-semibold text-ok-400">
                        Confirmed
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {isFetchingNextPage && <p className="mt-3 text-sm text-ink-400">Loading more…</p>}
      <div ref={sentinel} aria-hidden="true" className="h-px" />
    </section>
  );
}

/** Minimal admin: create a drop, see all orders. No editing or deleting. */
export function AdminPage() {
  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-bold">Admin</h1>
      <CreateDropForm />
      <OrdersTable />
    </div>
  );
}
