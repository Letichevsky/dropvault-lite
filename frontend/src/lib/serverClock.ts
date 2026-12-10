/*
 * Server time in the browser.
 *
 * Countdowns must not trust the player's clock (it can be minutes off). Every response that
 * carries serverTime gives a sample: offset = serverTime - (local time at the middle of the
 * request). The sample with the smallest round trip is the most precise, so it is kept until
 * it gets old (the local clock may be adjusted meanwhile); samples without a round trip (SSE
 * hello) are used only until a measured one arrives.
 */

const MAX_SAMPLE_AGE_MS = 60_000;

let offsetMs = 0;
let bestRttMs = Number.POSITIVE_INFINITY;
let bestAt = 0;

type LocalNow = () => number;
let localClock: LocalNow = () => Date.now();

/**
 * The browser's own clock. Everything that measures around a request (sentAt, receivedAt)
 * must use this, so the offset is computed from one clock source.
 */
export function localNow(): number {
  return localClock();
}

/** Current time on the server's clock, in ms since the epoch. */
export function serverNow(): number {
  return localNow() + offsetMs;
}

/**
 * Feeds a server timestamp. With sentAt/receivedAt (local ms around the request) the sample
 * is corrected for half the round trip; without them it is a rough sample.
 */
export function syncServerClock(serverTime: Date, sentAt?: number, receivedAt?: number): void {
  const now = localNow();
  const measured = sentAt !== undefined && receivedAt !== undefined;
  const rtt = measured ? Math.max(0, receivedAt - sentAt) : Number.POSITIVE_INFINITY;
  const stale = now - bestAt > MAX_SAMPLE_AGE_MS;
  if (rtt <= bestRttMs || stale) {
    const localMid = measured ? (sentAt + receivedAt) / 2 : now;
    offsetMs = serverTime.getTime() - localMid;
    bestRttMs = rtt;
    bestAt = now;
  }
}

/** For tests: replace the local clock and forget all samples. */
export function resetServerClock(now: LocalNow = () => Date.now()): void {
  localClock = now;
  offsetMs = 0;
  bestRttMs = Number.POSITIVE_INFINITY;
  bestAt = 0;
}
