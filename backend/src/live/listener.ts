import pg from 'pg';

/*
 * One dedicated Postgres connection per backend instance that LISTENs for notifications.
 *
 * - It cannot come from the pool: LISTEN belongs to a session, and pooled connections are
 *   shared. (For the same reason this does not work through PgBouncer in transaction mode.)
 * - NOTIFY is delivered after the sending transaction commits, to every listening session,
 *   so every instance receives every event and fans it out to its own SSE clients.
 * - If the connection drops, notifications sent meanwhile are lost (Postgres does not queue
 *   them for a session that is gone). On reconnect it reports `onResync`, and the hub tells
 *   clients to re-fetch instead of trusting a stream with a gap.
 * - Reconnects with exponential backoff (capped), forever, until stop().
 */

export interface PgListenerOptions {
  connectionString: string;
  channels: readonly string[];
  onNotification: (channel: string, payload: string) => void;
  /** Called after a reconnect: events may have been missed. */
  onResync: () => void;
  log: { info(obj: object, msg: string): void; warn(obj: object, msg: string): void };
  connectTimeoutMs?: number;
  reconnectBaseMs?: number;
  reconnectMaxMs?: number;
}

export interface PgListener {
  start(): Promise<void>;
  stop(): Promise<void>;
  /** Backend process id of the current listening session (for tests and diagnostics). */
  backendPid(): number | null;
}

const CHANNEL_RE = /^[a-z_]+$/;

export function createPgListener(opts: PgListenerOptions): PgListener {
  for (const c of opts.channels) {
    // Channel names go into LISTEN as identifiers (they cannot be bound parameters).
    if (!CHANNEL_RE.test(c)) throw new Error(`Invalid channel name: ${c}`);
  }
  const base = opts.reconnectBaseMs ?? 250;
  const max = opts.reconnectMaxMs ?? 10_000;

  let client: pg.Client | null = null;
  let pid: number | null = null;
  let stopped = false;
  let attempts = 0;
  let everConnected = false;
  let reconnectTimer: NodeJS.Timeout | undefined;

  const scheduleReconnect = () => {
    if (stopped || reconnectTimer) return;
    const delay = Math.min(max, base * 2 ** attempts);
    attempts++;
    opts.log.warn({ delayMs: delay }, 'live listener disconnected, reconnecting');
    reconnectTimer = setTimeout(() => {
      reconnectTimer = undefined;
      void connect().catch(() => scheduleReconnect());
    }, delay);
  };

  async function connect(): Promise<void> {
    const c = new pg.Client({
      connectionString: opts.connectionString,
      keepAlive: true,
      keepAliveInitialDelayMillis: 10_000,
      connectionTimeoutMillis: opts.connectTimeoutMs ?? 5_000,
      application_name: 'dropvault-listener',
    });
    let lost = false;
    const onLost = () => {
      if (lost) return;
      lost = true;
      if (client === c) {
        client = null;
        pid = null;
      }
      c.removeAllListeners('notification');
      void c.end().catch(() => undefined);
      scheduleReconnect();
    };
    c.on('error', onLost);
    c.on('end', onLost);
    c.on('notification', (msg) => {
      if (msg.payload !== undefined) opts.onNotification(msg.channel, msg.payload);
    });

    try {
      await c.connect();
      for (const channel of opts.channels) await c.query(`LISTEN ${channel}`);
      const { rows } = await c.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
      pid = rows[0]?.pid ?? null;
    } catch (err) {
      lost = true;
      c.removeAllListeners();
      c.on('error', () => undefined);
      void c.end().catch(() => undefined);
      throw err;
    }
    if (stopped) {
      await c.end().catch(() => undefined);
      return;
    }
    client = c;
    attempts = 0;
    opts.log.info({ channels: opts.channels }, 'live listener connected');
    if (everConnected) opts.onResync();
    everConnected = true;
  }

  return {
    async start() {
      stopped = false;
      await connect();
    },
    async stop() {
      stopped = true;
      clearTimeout(reconnectTimer);
      reconnectTimer = undefined;
      const c = client;
      client = null;
      pid = null;
      if (c) {
        c.removeAllListeners();
        c.on('error', () => undefined);
        await c.end().catch(() => undefined);
      }
    },
    backendPid: () => pid,
  };
}
