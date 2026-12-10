import { z } from 'zod';

/*
 * Runtime contracts for everything the browser receives: API responses and SSE events are
 * parsed here before any component sees them. A response that does not match is treated
 * as an error (never rendered half-valid), and an event that does not match is dropped.
 *
 * Objects are not strict: extra fields the backend adds later are ignored, missing or
 * wrongly typed fields are rejected.
 */

/** An ISO-8601 timestamp from the server, as a Date. */
const isoDate = z.iso.datetime({ offset: true }).transform((s) => new Date(s));

/**
 * Image URLs come from the API (ASSETS_BASE_URL may point them to a CDN). Only same-origin
 * paths or http(s) URLs are accepted, so a value can never become a javascript: URL.
 */
const assetUrl = z
  .string()
  .refine((v) => /^\/images\/[A-Za-z0-9/_.-]+$/.test(v) || /^https?:\/\/[^\s"'<>]+$/.test(v), 'not a safe asset URL');

export const categorySchema = z.enum(['currency_pack', 'skin', 'bundle']);
export type Category = z.infer<typeof categorySchema>;

export const playerSchema = z.object({
  id: z.uuid(),
  username: z.string(),
  displayName: z.string(),
  // Only decides what the UI shows; the server checks the role on every admin request.
  role: z.enum(['player', 'admin']).default('player'),
});
export type Player = z.infer<typeof playerSchema>;
export const meSchema = z.object({ player: playerSchema });

export const gameSchema = z.object({
  id: z.string(),
  name: z.string(),
  coverUrl: assetUrl,
  logoUrl: assetUrl,
  backdropUrl: assetUrl,
  coinUrl: assetUrl,
});
export type Game = z.infer<typeof gameSchema>;
export const gamesSchema = z.object({ games: z.array(gameSchema) });

export const offerSchema = z.object({
  id: z.uuid(),
  gameId: z.string(),
  gameName: z.string(),
  name: z.string(),
  category: categorySchema,
  priceCents: z.number().int().nonnegative(),
  imageUrl: assetUrl.nullable(),
  opensAt: isoDate,
  stock: z.number().int().nonnegative(),
  available: z.number().int().nonnegative(),
  status: z.enum(['upcoming', 'live', 'sold_out']),
  coins: z.number().int().positive().nullable(),
});
export type Offer = z.infer<typeof offerSchema>;

export const offersPageSchema = z.object({
  offers: z.array(offerSchema),
  nextCursor: z.string().nullable(),
  // "similar": nothing contained the search text; these are the closest names (did you mean).
  match: z.enum(['exact', 'similar']).default('exact'),
  serverTime: isoDate,
});
export type OffersPage = z.infer<typeof offersPageSchema>;

const reservationStatus = z.enum(['active', 'completed', 'expired']);
const paymentStatus = z.enum(['pending', 'failed', 'succeeded']);
const orderSchema = z.object({ id: z.uuid(), status: z.enum(['confirmed', 'refund_required']) });

export const reservationCreatedSchema = z.object({
  reservation: z.object({
    id: z.uuid(),
    offerId: z.uuid(),
    quantity: z.number().int().min(1).max(3),
    status: reservationStatus,
    expiresAt: isoDate,
  }),
  serverTime: isoDate,
});

export const reservationViewSchema = z.object({
  reservation: z.object({
    id: z.uuid(),
    offerId: z.uuid(),
    offerName: z.string(),
    quantity: z.number().int().min(1).max(3),
    status: reservationStatus,
    expiresAt: isoDate,
    payment: z.object({ id: z.uuid(), status: paymentStatus }).nullable(),
    // The order it led to: a late payment can confirm one while the reservation stays expired.
    order: z.object({ id: z.uuid(), status: z.enum(['confirmed', 'refund_required']) }).nullable().default(null),
  }),
  serverTime: isoDate,
});
export type ReservationView = z.infer<typeof reservationViewSchema>['reservation'];

export const checkoutSchema = z.object({
  paymentId: z.uuid(),
  amountCents: z.number().int().positive(),
  status: z.enum(['pending', 'failed']),
  expiresAt: isoDate,
  // The provider's pay page; the browser is sent there. Only http(s).
  payUrl: z.url({ protocol: /^https?$/ }),
  serverTime: isoDate,
});
export type Checkout = z.infer<typeof checkoutSchema>;

export const paymentSchema = z.object({
  payment: z.object({
    id: z.uuid(),
    status: paymentStatus,
    reservationId: z.uuid(),
    order: orderSchema.nullable(),
  }),
});
export type PaymentView = z.infer<typeof paymentSchema>['payment'];

export const purchaseSchema = z.object({
  id: z.uuid(),
  offerId: z.uuid(),
  offerName: z.string(),
  category: categorySchema,
  imageUrl: assetUrl.nullable(),
  gameName: z.string(),
  quantity: z.number().int().min(1).max(3),
  amountCents: z.number().int().positive(),
  status: z.enum(['confirmed', 'refund_required']),
  purchasedAt: isoDate,
  coins: z.number().int().positive().nullable(),
});
export type Purchase = z.infer<typeof purchaseSchema>;
export const purchasesPageSchema = z.object({ purchases: z.array(purchaseSchema), nextCursor: z.string().nullable() });

/** A reservation of mine that still holds units. */
export const activeReservationSchema = z.object({
  id: z.uuid(),
  offerId: z.uuid(),
  offerName: z.string(),
  category: categorySchema,
  imageUrl: assetUrl.nullable(),
  gameName: z.string(),
  quantity: z.number().int().min(1).max(3),
  amountCents: z.number().int().positive(),
  coins: z.number().int().positive().nullable(),
  expiresAt: isoDate,
});
export type ActiveReservation = z.infer<typeof activeReservationSchema>;
export const myReservationsSchema = z.object({
  reservations: z.array(activeReservationSchema),
  ownedUnits: z.array(z.object({ offerId: z.uuid(), units: z.number().int().min(1) })),
  maxUnitsPerOffer: z.number().int().min(1),
  serverTime: isoDate,
});
export type MyReservations = z.infer<typeof myReservationsSchema>;

// ----- admin -----

export const adminImagesSchema = z.object({
  games: z.array(
    z.object({
      gameId: z.string(),
      images: z.array(z.object({ url: assetUrl, path: z.string(), usedBy: z.string() })),
    }),
  ),
});
export type AdminImages = z.infer<typeof adminImagesSchema>['games'];

export const createdDropSchema = z.object({ offer: z.object({ id: z.uuid(), name: z.string() }) });

export const adminOrderSchema = z.object({
  id: z.uuid(),
  playerUsername: z.string(),
  playerName: z.string(),
  offerName: z.string(),
  gameName: z.string(),
  quantity: z.number().int().min(1),
  amountCents: z.number().int().positive(),
  status: z.enum(['confirmed', 'refund_required']),
  createdAt: isoDate,
});
export type AdminOrder = z.infer<typeof adminOrderSchema>;
export const adminOrdersPageSchema = z.object({ orders: z.array(adminOrderSchema), nextCursor: z.string().nullable() });

/** Error bodies: always { error: CODE }, sometimes with more. */
export const errorBodySchema = z.object({
  error: z.string(),
  message: z.string().optional(),
  reservationId: z.uuid().optional(),
  // LIMIT_REACHED: how many more units of this drop the player may still reserve.
  remaining: z.number().int().min(0).optional(),
  // Validation errors: which field is wrong and why (e.g. the admin's create form).
  issues: z.array(z.object({ field: z.string(), message: z.string() })).optional(),
});

// ----- live events (SSE) -----

export const liveEventSchemas = {
  hello: z.object({ serverTime: isoDate }),
  resync: z.object({ serverTime: isoDate }),
  stock: z.object({ offerId: z.uuid(), available: z.number().int().nonnegative(), serverTime: isoDate }),
  payment: z.object({ paymentId: z.uuid(), status: paymentStatus, order: orderSchema.nullable() }),
  offer: z.object({ offerId: z.uuid(), serverTime: isoDate }),
} as const;

export type LiveEvent =
  | { type: 'offer'; data: z.infer<(typeof liveEventSchemas)['offer']> }
  | { type: 'hello'; data: z.infer<(typeof liveEventSchemas)['hello']> }
  | { type: 'resync'; data: z.infer<(typeof liveEventSchemas)['resync']> }
  | { type: 'stock'; data: z.infer<(typeof liveEventSchemas)['stock']> }
  | { type: 'payment'; data: z.infer<(typeof liveEventSchemas)['payment']> };

/** Parses one SSE event; null if the type is unknown or the data does not match. */
export function parseLiveEvent(type: string, raw: string): LiveEvent | null {
  if (!(type in liveEventSchemas)) return null;
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return null;
  }
  const schema = liveEventSchemas[type as keyof typeof liveEventSchemas];
  const parsed = schema.safeParse(json);
  return parsed.success ? ({ type, data: parsed.data } as LiveEvent) : null;
}
