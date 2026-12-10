import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { ApiError, apiRequest } from './client';
import { gamesSchema, meSchema, type Player } from './schemas';

/** Query keys in one place, so invalidation never misses a spelling. */
export const queryKeys = {
  me: ['me'] as const,
  games: ['games'] as const,
  offers: ['offers'] as const,
  reservation: (id: string) => ['reservation', id] as const,
  payment: (id: string) => ['payment', id] as const,
  purchases: ['purchases'] as const,
  myReservations: ['myReservations'] as const,
};

// Logout answers 204 with no body.
const anyBody = z.unknown();

/** Keys whose data belongs to the logged-in player; dropped when the session changes. */
const PLAYER_SCOPED = [['reservation'], ['payment'], ['purchases'], ['myReservations']] as const;

function forgetPlayerData(qc: QueryClient): void {
  for (const key of PLAYER_SCOPED) qc.removeQueries({ queryKey: key });
}

/** The logged-in player, or null. A 401 is an answer here, not an error. */
export function useMe() {
  return useQuery({
    queryKey: queryKeys.me,
    queryFn: async ({ signal }): Promise<Player | null> => {
      try {
        return (await apiRequest('/auth/me', meSchema, { signal })).player;
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) return null;
        throw err;
      }
    },
    staleTime: 60_000,
    retry: (count, err) => !(err instanceof ApiError && err.status < 500) && count < 2,
  });
}

export function useLogin() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { username: string; password: string }) =>
      apiRequest('/auth/login', meSchema, { method: 'POST', body: input }),
    onSuccess: ({ player }) => {
      // A different player may have been logged in on this device before.
      forgetPlayerData(qc);
      qc.setQueryData(queryKeys.me, player);
    },
  });
}

export function useLogout() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      // 204 has no body; the schema accepts anything for it.
      await apiRequest('/auth/logout', anyBody, { method: 'POST' });
    },
    onSettled: () => {
      forgetPlayerData(qc);
      qc.setQueryData(queryKeys.me, null);
    },
  });
}

export function useGames() {
  return useQuery({
    queryKey: queryKeys.games,
    queryFn: ({ signal }) => apiRequest('/games', gamesSchema, { signal }).then((r) => r.games),
    staleTime: 5 * 60_000,
  });
}
