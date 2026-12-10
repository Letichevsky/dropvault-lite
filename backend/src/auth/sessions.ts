import { createHash, randomBytes } from 'node:crypto';
import type { Clock } from '../clock.js';
import type { Db } from '../db/pool.js';

/*
 * Opaque server-side sessions.
 * The cookie holds 256 random bits; the database stores only their SHA-256, so a leaked
 * sessions table does not leak usable sessions. Logout deletes the row, so a session can
 * be revoked immediately (a signed stateless token could not be).
 */

export type Role = 'player' | 'admin';

export interface SessionPlayer {
  id: string;
  username: string;
  displayName: string;
  /** Read from the database on every request, so a role change applies immediately. */
  role: Role;
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** Creates a session and returns the raw token for the cookie. A new token every login. */
export async function createSession(
  db: Db,
  clock: Clock,
  playerId: string,
  ttlHours: number,
): Promise<{ token: string; expiresAt: Date }> {
  const now = clock.now();
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(now.getTime() + ttlHours * 3_600_000);
  await db.query('INSERT INTO sessions (token_hash, player_id, created_at, expires_at) VALUES ($1, $2, $3, $4)', [
    hashToken(token),
    playerId,
    now,
    expiresAt,
  ]);
  return { token, expiresAt };
}

/** One indexed lookup per authenticated request. Expired sessions do not authenticate. */
export async function findSessionPlayer(db: Db, clock: Clock, token: string): Promise<SessionPlayer | null> {
  return (await findSession(db, clock, token))?.player ?? null;
}

export interface ActiveSession {
  player: SessionPlayer;
  tokenHash: string;
  expiresAt: Date;
}

/** The session behind a token, if it is still valid. Long-lived streams bind to it. */
export async function findSession(db: Db, clock: Clock, token: string): Promise<ActiveSession | null> {
  const tokenHash = hashToken(token);
  const { rows } = await db.query<{ id: string; username: string; display_name: string; role: Role; expires_at: Date }>(
    `SELECT p.id, p.username, p.display_name, p.role, s.expires_at
       FROM sessions s
       JOIN players p ON p.id = s.player_id
      WHERE s.token_hash = $1 AND s.expires_at > $2`,
    [tokenHash, clock.now()],
  );
  const r = rows[0];
  if (!r) return null;
  return {
    player: { id: r.id, username: r.username, displayName: r.display_name, role: r.role },
    tokenHash,
    expiresAt: r.expires_at,
  };
}

export async function deleteSession(db: Db, token: string): Promise<void> {
  await db.query('DELETE FROM sessions WHERE token_hash = $1', [hashToken(token)]);
}

/** Housekeeping: removes expired sessions. Returns how many were removed. */
export async function purgeExpiredSessions(db: Db, clock: Clock): Promise<number> {
  const { rowCount } = await db.query('DELETE FROM sessions WHERE expires_at <= $1', [clock.now()]);
  return rowCount ?? 0;
}
