import type { ServerResponse } from 'node:http';
import type { Clock } from '../clock.js';
import type { Db } from '../db/pool.js';
import { availabilityOf } from '../offers/queries.js';
import { findPlayerPayment } from '../store/queries.js';
import { isUuid } from '../validation.js';

/*
 * Live updates over Server-Sent Events, fed by Postgres LISTEN/NOTIFY.
 *
 * Events (text/event-stream):
 *   hello    {serverTime}                           first event on every connection
 *   stock    {offerId, available, serverTime}       free stock changed (public)
 *   payment  {paymentId, status, order}             only to the payment's owner
 *   resync   {serverTime}                           events may have been missed: re-fetch
 *   offer    {offerId, serverTime}                  a new drop was created (public): re-fetch
 *                                                   the list; which lists it belongs to depends
 *                                                   on each client's filters, so no payload
 *
 * A stream opened with a session is bound to it: when the session row is deleted (logout,
 * replaced by a new login, cleanup) the `session_ended` notification closes its streams on
 * every instance, and a stream never outlives its session's expiry. Anonymous streams carry
 * no player and only get public events.
 *
 * Client contract: open the stream first, re-fetch the list when `hello` (or `resync`)
 * arrives, then apply events. That closes the gap between loading the list and connecting.
 * EventSource reconnects on its own; every reconnect gets a fresh `hello`.
 *
 * Cost: a stock change costs one query per backend instance, not per client. Notifications
 * are coalesced per offer for a short window (a hot drop commits many reservations per
 * second), read in one query for all changed offers, and only values that actually changed
 * are sent. With no client connected nothing is queried.
 *
 * Bounds: a global and a per-IP connection limit; one shared heartbeat timer (keeps proxies
 * from closing idle streams and finds dead clients); a maximum stream lifetime, after which
 * the client reconnects and the session is checked again; a client that stops reading
 * (write buffer full) is dropped instead of buffering without limit; closeAll() ends every
 * stream on shutdown (Fastify preClose), so app.close() is not held open by them.
 */

export interface LiveHubOptions {
  db: Db;
  clock: Clock;
  log: { info(obj: object, msg: string): void; warn(obj: object, msg: string): void; error(obj: object, msg: string): void };
  heartbeatMs: number;
  maxConnections: number;
  maxConnectionsPerIp: number;
  maxLifetimeMs: number;
  coalesceMs: number;
}

/** Channels the LISTEN connection must subscribe to. */
export const LIVE_CHANNELS = ['offer_stock', 'payment_status', 'session_ended', 'offer_created'] as const;

export interface StreamSession {
  playerId: string;
  tokenHash: string;
  expiresAt: Date;
}

interface Connection {
  id: number;
  ip: string;
  playerId: string | null;
  tokenHash: string | null;
  res: ServerResponse;
  lifetime: NodeJS.Timeout;
}

export type Admission = { ok: true } | { ok: false; status: 429 | 503; error: string };

export class LiveHub {
  private readonly connections = new Map<number, Connection>();
  private readonly perIp = new Map<string, number>();
  private readonly pendingStock = new Set<string>();
  private readonly lastSentStock = new Map<string, number>();
  private flushTimer: NodeJS.Timeout | undefined;
  private heartbeat: NodeJS.Timeout | undefined;
  private nextId = 1;
  private closing = false;

  constructor(private readonly opts: LiveHubOptions) {}

  get size(): number {
    return this.connections.size;
  }

  /** Checks the limits. Call right before open(), with no await in between. */
  admit(ip: string): Admission {
    if (this.closing) return { ok: false, status: 503, error: 'SHUTTING_DOWN' };
    if (this.connections.size >= this.opts.maxConnections) return { ok: false, status: 503, error: 'TOO_MANY_STREAMS' };
    if ((this.perIp.get(ip) ?? 0) >= this.opts.maxConnectionsPerIp) {
      return { ok: false, status: 429, error: 'TOO_MANY_STREAMS_FROM_IP' };
    }
    return { ok: true };
  }

  /** Takes over a raw response that already has the SSE headers written. */
  open(res: ServerResponse, ip: string, session: StreamSession | null): void {
    const id = this.nextId++;
    // Never longer than the stream lifetime, and never past the session's own expiry.
    const sessionLeftMs = session ? session.expiresAt.getTime() - this.opts.clock.now().getTime() : Infinity;
    const lifetime = setTimeout(() => this.close(id), Math.max(0, Math.min(this.opts.maxLifetimeMs, sessionLeftMs)));
    lifetime.unref();
    const conn: Connection = {
      id,
      ip,
      playerId: session?.playerId ?? null,
      tokenHash: session?.tokenHash ?? null,
      res,
      lifetime,
    };
    this.connections.set(id, conn);
    this.perIp.set(ip, (this.perIp.get(ip) ?? 0) + 1);
    // Whatever ends the response (client gone, lifetime, shutdown) cleans up exactly once.
    res.on('close', () => this.forget(id));

    this.write(conn, 'retry: 3000\n\n');
    this.send(conn, 'hello', { serverTime: this.opts.clock.now() });
    this.startHeartbeat();
  }

  /** Called by the listener for every NOTIFY. */
  onNotification(channel: string, payload: string): void {
    if (channel === 'offer_stock') {
      if (!isUuid(payload)) return;
      this.pendingStock.add(payload);
      this.flushTimer ??= setTimeout(() => void this.flushStock(), this.opts.coalesceMs);
      return;
    }
    if (channel === 'payment_status') {
      void this.deliverPayment(payload);
      return;
    }
    if (channel === 'offer_created') {
      if (isUuid(payload) && this.connections.size > 0) {
        this.broadcast('offer', { offerId: payload, serverTime: this.opts.clock.now() });
      }
      return;
    }
    if (channel === 'session_ended' && /^[0-9a-f]{64}$/.test(payload)) this.closeSession(payload);
  }

  /** Closes every stream bound to a session that no longer exists. */
  private closeSession(tokenHash: string): void {
    for (const conn of [...this.connections.values()]) {
      if (conn.tokenHash === tokenHash) this.close(conn.id);
    }
  }

  /** The listener reconnected: events may have been lost while it was down. */
  onResync(): void {
    this.lastSentStock.clear();
    this.broadcast('resync', { serverTime: this.opts.clock.now() });
  }

  /** Ends every stream and stops timers. For Fastify preClose. */
  closeAll(): void {
    this.closing = true;
    clearInterval(this.heartbeat);
    clearTimeout(this.flushTimer);
    this.heartbeat = undefined;
    this.flushTimer = undefined;
    for (const id of [...this.connections.keys()]) this.close(id);
  }

  private async flushStock(): Promise<void> {
    this.flushTimer = undefined;
    const ids = [...this.pendingStock];
    this.pendingStock.clear();
    if (ids.length === 0 || this.connections.size === 0) return;
    try {
      const now = this.opts.clock.now();
      const available = await availabilityOf(this.opts.db, ids, now);
      for (const [offerId, value] of available) {
        if (this.lastSentStock.get(offerId) === value) continue;
        this.lastSentStock.set(offerId, value);
        this.broadcast('stock', { offerId, available: value, serverTime: now });
      }
    } catch (err) {
      // Try these offers again with the next batch rather than dropping the update.
      for (const id of ids) this.pendingStock.add(id);
      this.flushTimer ??= setTimeout(() => void this.flushStock(), this.opts.coalesceMs);
      this.opts.log.error({ err }, 'live stock update failed, will retry');
    }
  }

  private async deliverPayment(payload: string): Promise<void> {
    let paymentId: unknown;
    let playerId: unknown;
    try {
      ({ paymentId, playerId } = JSON.parse(payload) as { paymentId?: unknown; playerId?: unknown });
    } catch {
      return;
    }
    if (typeof paymentId !== 'string' || typeof playerId !== 'string') return;
    // Only the owner's streams; skip the query entirely if the owner is not connected here.
    const targets = [...this.connections.values()].filter((c) => c.playerId === playerId);
    if (targets.length === 0) return;
    try {
      const payment = await findPlayerPayment(this.opts.db, { paymentId, playerId });
      if (!payment) return;
      const data = { paymentId: payment.id, status: payment.status, order: payment.order };
      for (const conn of targets) this.send(conn, 'payment', data);
    } catch (err) {
      this.opts.log.error({ err }, 'live payment update failed');
    }
  }

  private broadcast(event: string, data: unknown): void {
    const chunk = this.format(event, data);
    for (const conn of [...this.connections.values()]) this.write(conn, chunk);
  }

  private send(conn: Connection, event: string, data: unknown): void {
    this.write(conn, this.format(event, data));
  }

  private format(event: string, data: unknown): string {
    // JSON never contains a raw newline, so one data line is always a well-formed event.
    return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  }

  private write(conn: Connection, chunk: string): void {
    if (conn.res.writableEnded || conn.res.destroyed) return;
    const ok = conn.res.write(chunk);
    if (!ok) {
      // The client is not reading. Drop it instead of buffering without limit; it will
      // reconnect and re-fetch.
      this.opts.log.warn({ ip: conn.ip }, 'live stream dropped: client not reading');
      conn.res.destroy();
    }
  }

  private startHeartbeat(): void {
    if (this.heartbeat) return;
    this.heartbeat = setInterval(() => {
      for (const conn of [...this.connections.values()]) this.write(conn, ': ping\n\n');
    }, this.opts.heartbeatMs);
    this.heartbeat.unref();
  }

  private close(id: number): void {
    const conn = this.connections.get(id);
    if (!conn) return;
    conn.res.end();
    this.forget(id);
  }

  private forget(id: number): void {
    const conn = this.connections.get(id);
    if (!conn) return;
    clearTimeout(conn.lifetime);
    this.connections.delete(id);
    const n = (this.perIp.get(conn.ip) ?? 1) - 1;
    if (n > 0) this.perIp.set(conn.ip, n);
    else this.perIp.delete(conn.ip);
    if (this.connections.size === 0) {
      clearInterval(this.heartbeat);
      this.heartbeat = undefined;
    }
  }
}
