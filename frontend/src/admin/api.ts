import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '../api/client';
import { adminImagesSchema, adminOrdersPageSchema, createdDropSchema } from '../api/schemas';
import type { DropPayload } from './dropForm';

export const adminKeys = {
  images: ['admin', 'images'] as const,
  orders: (status: string) => ['admin', 'orders', status] as const,
};

export function useAdminImages() {
  return useQuery({
    queryKey: adminKeys.images,
    queryFn: ({ signal }) => apiRequest('/admin/images', adminImagesSchema, { signal }).then((r) => r.games),
    staleTime: 60_000,
  });
}

export function useCreateDrop() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (drop: DropPayload) => apiRequest('/admin/offers', createdDropSchema, { method: 'POST', body: drop }),
    // New art may now be available for other drops of that game.
    onSuccess: () => qc.invalidateQueries({ queryKey: adminKeys.images }),
  });
}

/** All orders, newest first; `onlyRefunds` narrows to refund_required. */
export function useAdminOrders(onlyRefunds: boolean) {
  return useInfiniteQuery({
    queryKey: adminKeys.orders(onlyRefunds ? 'refund_required' : 'all'),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) => {
      const p = new URLSearchParams({ limit: '25' });
      if (onlyRefunds) p.set('status', 'refund_required');
      if (pageParam) p.set('cursor', pageParam);
      return apiRequest(`/admin/orders?${p.toString()}`, adminOrdersPageSchema, { signal });
    },
    getNextPageParam: (last) => last.nextCursor,
  });
}
