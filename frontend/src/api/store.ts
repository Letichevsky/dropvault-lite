import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef } from 'react';
import { apiRequest } from './client';
import { queryKeys } from './queries';
import {
  checkoutSchema,
  offersPageSchema,
  paymentSchema,
  purchasesPageSchema,
  reservationCreatedSchema,
  reservationViewSchema,
} from './schemas';

export const OFFERS_PAGE_SIZE = 12;

/**
 * Offer list pages for one filter combination (the API query string is part of the key).
 *
 * keepPreviousData: when the filters change, the previous results stay on screen until the
 * new ones arrive (isPlaceholderData), instead of the list switching to "no data". Without
 * it every card unmounts into skeletons and mounts again, which is what made the page flash.
 */
export function useOffers(apiQuery: string) {
  return useInfiniteQuery({
    queryKey: [...queryKeys.offers, apiQuery],
    placeholderData: keepPreviousData,
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) => {
      const p = new URLSearchParams(apiQuery);
      p.set('limit', String(OFFERS_PAGE_SIZE));
      if (pageParam) p.set('cursor', pageParam);
      return apiRequest(`/offers?${p.toString()}`, offersPageSchema, { signal });
    },
    getNextPageParam: (last) => last.nextCursor,
  });
}

export const SHELF_SIZE = 4;
export const shelfKey = [...queryKeys.offers, 'shelf'] as const;

/**
 * A short row of offers for the home page ("live", "upcoming"): one small page, under the
 * offers key, so new-drop events and stream reconnects refresh it like every other list.
 */
export function useOfferShelf(apiQuery: string) {
  return useQuery({
    queryKey: [...shelfKey, apiQuery],
    queryFn: ({ signal }) => apiRequest(`/offers?${apiQuery}&limit=${SHELF_SIZE}`, offersPageSchema, { signal }),
  });
}

export function useReserve() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ offerId, quantity }: { offerId: string; quantity: number }) =>
      apiRequest(`/offers/${offerId}/reservations`, reservationCreatedSchema, { method: 'POST', body: { quantity } }),
    // A new hold, or an answer (already reserved, limit) that says the list is out of date.
    onSettled: () => qc.invalidateQueries({ queryKey: queryKeys.myReservations }),
  });
}

export function useReservation(id: string) {
  return useQuery({
    queryKey: queryKeys.reservation(id),
    queryFn: ({ signal }) => apiRequest(`/reservations/${id}`, reservationViewSchema, { signal }).then((r) => r.reservation),
  });
}

export function useCheckout() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (reservationId: string) =>
      apiRequest(`/reservations/${reservationId}/checkout`, checkoutSchema, { method: 'POST' }),
    onSettled: (_data, _err, reservationId) => qc.invalidateQueries({ queryKey: queryKeys.reservation(reservationId) }),
  });
}

/** How long the payment page keeps polling as a fallback to the live stream. */
export const PAYMENT_POLL_MS = 3_000;
export const PAYMENT_POLL_FOR_MS = 2 * 60_000;

/**
 * A payment's status, as set by the webhook. Live `payment` events update it immediately;
 * while it is still open, it is also polled for a while in case the stream is down.
 */
export function usePayment(id: string) {
  const startedAt = useRef(Date.now());
  return useQuery({
    queryKey: queryKeys.payment(id),
    queryFn: ({ signal }) => apiRequest(`/payments/${id}`, paymentSchema, { signal }).then((r) => r.payment),
    refetchInterval: (query) => {
      const p = query.state.data;
      const open = !p || p.status === 'pending' || (p.status === 'succeeded' && !p.order);
      return open && Date.now() - startedAt.current < PAYMENT_POLL_FOR_MS ? PAYMENT_POLL_MS : false;
    },
  });
}

export function usePurchases() {
  return useInfiniteQuery({
    queryKey: queryKeys.purchases,
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) =>
      apiRequest(`/me/purchases?limit=20${pageParam ? `&cursor=${encodeURIComponent(pageParam)}` : ''}`, purchasesPageSchema, {
        signal,
      }),
    getNextPageParam: (last) => last.nextCursor,
  });
}
