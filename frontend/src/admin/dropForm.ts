import { z } from 'zod';
import type { Category } from '../api/schemas';

/*
 * The create-drop form. The same category rules as the API and the database CHECKs, checked
 * here first for quick, readable feedback; the server decides.
 *   coin pack: coins required, no image (the game's coin is drawn)
 *   bundle:    image required, bonus coins optional
 *   car:       image required, no coins
 */

export interface DropFormValues {
  gameId: string;
  name: string;
  category: Category;
  /** Dollars as typed, e.g. "49.99". */
  price: string;
  stock: string;
  /** datetime-local value in the admin's own time zone, e.g. "2026-12-10T18:30". */
  opensAt: string;
  imageUrl: string;
  coins: string;
}

export interface DropPayload {
  gameId: string;
  name: string;
  category: Category;
  priceCents: number;
  stock: number;
  opensAt: string;
  imageUrl: string | null;
  coins: number | null;
}

export type DropFieldErrors = Partial<Record<keyof DropFormValues, string>>;

export const usesImage = (c: Category) => c !== 'currency_pack';
export const usesCoins = (c: Category) => c !== 'skin';
export const coinsRequired = (c: Category) => c === 'currency_pack';

const PRICE_RE = /^\d{1,5}(\.\d{1,2})?$/;
const INT_RE = /^\d+$/;

const schema = z
  .object({
    gameId: z.string().min(1, 'Choose a game.'),
    name: z.string().trim().min(1, 'Enter a name.').max(80, 'At most 80 characters.'),
    category: z.enum(['currency_pack', 'skin', 'bundle']),
    price: z
      .string()
      .trim()
      .regex(PRICE_RE, 'A price like 49.99.')
      .refine((v) => Number(v) > 0, 'The price must be above zero.')
      .refine((v) => Number(v) <= 10_000, 'At most $10,000.'),
    stock: z
      .string()
      .trim()
      .regex(INT_RE, 'A whole number of units.')
      .refine((v) => Number(v) >= 1, 'At least 1 unit.')
      .refine((v) => Number(v) <= 100_000, 'At most 100,000 units.'),
    opensAt: z.string().refine((v) => v !== '' && !Number.isNaN(new Date(v).getTime()), 'Choose the opening time.'),
    imageUrl: z.string(),
    coins: z.string().trim(),
  })
  .superRefine((v, ctx) => {
    if (usesImage(v.category) && !v.imageUrl) ctx.addIssue({ code: 'custom', path: ['imageUrl'], message: 'Pick an image.' });
    if (coinsRequired(v.category) && !v.coins) ctx.addIssue({ code: 'custom', path: ['coins'], message: 'How many coins are in the pack?' });
    if (usesCoins(v.category) && v.coins) {
      if (!INT_RE.test(v.coins) || Number(v.coins) < 1 || Number(v.coins) > 1_000_000) {
        ctx.addIssue({ code: 'custom', path: ['coins'], message: 'A whole number from 1 to 1,000,000.' });
      }
    }
  });

export function validateDrop(v: DropFormValues): { ok: true; payload: DropPayload } | { ok: false; errors: DropFieldErrors } {
  const parsed = schema.safeParse(v);
  if (!parsed.success) {
    const errors: DropFieldErrors = {};
    for (const issue of parsed.error.issues) {
      const field = issue.path[0] as keyof DropFormValues;
      errors[field] ??= issue.message;
    }
    return { ok: false, errors };
  }
  const d = parsed.data;
  return {
    ok: true,
    payload: {
      gameId: d.gameId,
      name: d.name,
      category: d.category,
      // Integer cents from the typed text, without floating point drift ("0.29" -> 29).
      priceCents: toCents(d.price),
      stock: Number(d.stock),
      // The admin picks a local time; the API gets the exact instant.
      opensAt: new Date(d.opensAt).toISOString(),
      imageUrl: usesImage(d.category) ? d.imageUrl : null,
      coins: usesCoins(d.category) && d.coins ? Number(d.coins) : null,
    },
  };
}

export function toCents(price: string): number {
  const [whole = '0', fraction = ''] = price.split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}

/** Server field names map onto form fields (priceCents -> price). */
export function serverFieldToForm(field: string): keyof DropFormValues | null {
  const map: Record<string, keyof DropFormValues> = {
    gameId: 'gameId',
    name: 'name',
    category: 'category',
    priceCents: 'price',
    stock: 'stock',
    opensAt: 'opensAt',
    imageUrl: 'imageUrl',
    coins: 'coins',
  };
  return map[field] ?? null;
}
