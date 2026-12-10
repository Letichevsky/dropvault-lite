import { useSyncExternalStore } from 'react';
import { serverNow } from './serverClock';

/*
 * One shared 1 Hz ticker for every countdown on the page, aligned to the start of each
 * server-clock second (so all countdowns change together and never skip a number), instead
 * of one timer per card. It runs only while something is subscribed.
 *
 * Components subscribe through hooks that return a snapshot; React re-renders a component
 * only when its snapshot changes. So a countdown re-renders once a second, while a component
 * that only needs "has this moment passed?" re-renders exactly once, when it flips.
 */

const listeners = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | undefined;

function schedule(): void {
  const delay = 1000 - (serverNow() % 1000) + 5;
  timer = setTimeout(() => {
    for (const listener of [...listeners]) listener();
    if (listeners.size > 0) schedule();
  }, delay);
}

export function subscribeTick(listener: () => void): () => void {
  listeners.add(listener);
  if (listeners.size === 1) schedule();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      clearTimeout(timer);
      timer = undefined;
    }
  };
}

/** Whole seconds left until target (server clock), never below 0. Re-renders every second. */
export function useSecondsLeft(target: Date): number {
  const targetMs = target.getTime();
  return useSyncExternalStore(subscribeTick, () => Math.max(0, Math.ceil((targetMs - serverNow()) / 1000)));
}

/** Whether target (server clock) has been reached. Re-renders only when this flips. */
export function useHasPassed(target: Date): boolean {
  const targetMs = target.getTime();
  return useSyncExternalStore(subscribeTick, () => serverNow() >= targetMs);
}

/** "2:05", "1:02:03", "3d 4h" for countdown display. */
export function formatDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const days = Math.floor(s / 86_400);
  const hours = Math.floor((s % 86_400) / 3600);
  const minutes = Math.floor((s % 3600) / 60);
  const seconds = s % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}:${pad(minutes)}:${pad(seconds)}`;
  return `${minutes}:${pad(seconds)}`;
}
