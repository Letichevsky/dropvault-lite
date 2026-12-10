import type { Clock } from '../clock.js';
import type { Db } from '../db/pool.js';

/*
 * Login brute-force protection: fixed-window counters per IP and per username.
 *
 * Count first, then verify: every attempt atomically increments both counters BEFORE the
 * password is checked. Parallel attempts therefore cannot all slip through a "check, then
 * increment" gap, and a blocked attempt never reaches scrypt (no CPU spent on an attacker).
 * A successful login clears the username counter and gives the attempt back to the IP
 * counter, so in effect both count failures.
 *
 * The username counter applies to names that do not exist too, so throttling does not
 * reveal which usernames are real.
 */

export interface ThrottleLimits {
  maxPerIp: number;
  maxPerUsername: number;
  windowMinutes: number;
}

export interface ThrottleDecision {
  allowed: boolean;
  /** Seconds until the blocking window ends (only when not allowed). */
  retryAfterSeconds: number;
}

export const ipKey = (ip: string) => `ip:${ip}`;
export const userKey = (username: string) => `user:${username}`;

export async function registerLoginAttempt(
  db: Db,
  clock: Clock,
  limits: ThrottleLimits,
  ip: string,
  username: string,
): Promise<ThrottleDecision> {
  const now = clock.now();
  const windowMs = limits.windowMinutes * 60_000;
  const windowStartedBefore = new Date(now.getTime() - windowMs);

  // One statement increments both counters. A window older than windowMinutes restarts
  // at 1. ON CONFLICT on the primary key makes concurrent attempts on the same key queue
  // on that row and count one by one. Rows are always locked in the order ip, user, so
  // two logins can never deadlock on each other.
  const { rows } = await db.query<{ key: string; failures: number; window_start: Date }>(
    `INSERT INTO login_throttle (key, failures, window_start)
     VALUES ($1, 1, $3), ($2, 1, $3)
     ON CONFLICT (key) DO UPDATE SET
       failures     = CASE WHEN login_throttle.window_start <= $4 THEN 1  ELSE login_throttle.failures + 1 END,
       window_start = CASE WHEN login_throttle.window_start <= $4 THEN $3 ELSE login_throttle.window_start END
     RETURNING key, failures, window_start`,
    [ipKey(ip), userKey(username), now, windowStartedBefore],
  );

  let retryAfterMs = 0;
  for (const r of rows) {
    const max = r.key.startsWith('ip:') ? limits.maxPerIp : limits.maxPerUsername;
    if (r.failures > max) {
      retryAfterMs = Math.max(retryAfterMs, r.window_start.getTime() + windowMs - now.getTime());
    }
  }
  return { allowed: retryAfterMs === 0, retryAfterSeconds: Math.ceil(retryAfterMs / 1000) };
}

/**
 * After a successful login: return the attempt to the IP counter, reset the username one.
 * Two separate autocommit statements, each locking a single row, so this can never
 * deadlock with registerLoginAttempt (which locks ip, then user).
 */
export async function registerLoginSuccess(db: Db, ip: string, username: string): Promise<void> {
  await db.query('UPDATE login_throttle SET failures = failures - 1 WHERE key = $1 AND failures > 0', [ipKey(ip)]);
  await db.query('DELETE FROM login_throttle WHERE key = $1', [userKey(username)]);
}

/** Housekeeping: drops counters whose window has ended. */
export async function purgeExpiredThrottle(db: Db, clock: Clock, windowMinutes: number): Promise<number> {
  const before = new Date(clock.now().getTime() - windowMinutes * 60_000);
  const { rowCount } = await db.query('DELETE FROM login_throttle WHERE window_start <= $1', [before]);
  return rowCount ?? 0;
}
