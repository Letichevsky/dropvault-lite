import { randomBytes } from 'node:crypto';
import type { Clock } from '../clock.js';
import type { Db } from '../db/pool.js';
import { hashPassword, verifyPassword } from './password.js';
import { createSession, type SessionPlayer } from './sessions.js';
import { registerLoginAttempt, registerLoginSuccess, type ThrottleLimits } from './throttle.js';

export type LoginResult =
  | { ok: true; player: SessionPlayer; token: string; expiresAt: Date }
  | { ok: false; reason: 'invalid_credentials' }
  | { ok: false; reason: 'throttled'; retryAfterSeconds: number };

export interface LoginDeps {
  db: Db;
  clock: Clock;
  throttle: ThrottleLimits;
  sessionTtlHours: number;
}

// Verified against when the username does not exist, so a wrong username takes as long
// as a wrong password (no username enumeration by timing). Computed once, lazily.
let dummyHash: Promise<string> | undefined;
const getDummyHash = () => (dummyHash ??= hashPassword(randomBytes(16).toString('hex')));

/** Usernames are case-insensitive and stored lowercase. */
export function normalizeUsername(username: string): string {
  return username.trim().toLowerCase();
}

export async function login(
  deps: LoginDeps,
  input: { username: string; password: string; ip: string },
): Promise<LoginResult> {
  const username = normalizeUsername(input.username);

  // 1. Count the attempt before doing any expensive work.
  const throttle = await registerLoginAttempt(deps.db, deps.clock, deps.throttle, input.ip, username);
  if (!throttle.allowed) return { ok: false, reason: 'throttled', retryAfterSeconds: throttle.retryAfterSeconds };

  // 2. Same work whether or not the username exists.
  const { rows } = await deps.db.query<{
    id: string;
    username: string;
    display_name: string;
    role: SessionPlayer['role'];
    password_hash: string;
  }>('SELECT id, username, display_name, role, password_hash FROM players WHERE username = $1', [username]);
  const player = rows[0];
  const valid = await verifyPassword(input.password, player?.password_hash ?? (await getDummyHash()));
  if (!player || !valid) return { ok: false, reason: 'invalid_credentials' };

  // 3. Success: clear the counters and open a fresh session (new token every login, so a
  // token planted before login is never reused: no session fixation).
  await registerLoginSuccess(deps.db, input.ip, username);
  const session = await createSession(deps.db, deps.clock, player.id, deps.sessionTtlHours);
  return {
    ok: true,
    player: { id: player.id, username: player.username, displayName: player.display_name, role: player.role },
    ...session,
  };
}
