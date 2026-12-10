import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/app.js';
import type { Clock } from '../../src/clock.js';
import { loadConfig } from '../../src/config.js';
import type { Db } from '../../src/db/pool.js';
import { LIVE_CHANNELS } from '../../src/live/hub.js';
import { createPgListener, type PgListener } from '../../src/live/listener.js';
import { testDatabaseUrl } from './db.js';
import { TEST_PAYMENT_SECRET } from './webhook.js';

const quietLog = { info: () => undefined, warn: () => undefined, error: () => undefined };

/** A real listening backend with live updates and its own LISTEN connection. */
export async function startLiveServer(
  db: Db,
  clock: Clock,
  env: Record<string, string> = {},
): Promise<{ app: FastifyInstance; listener: PgListener; url: string; stop: () => Promise<void> }> {
  const app = buildApp({
    config: loadConfig({
      DATABASE_URL: testDatabaseUrl(),
      PAYMENT_PROVIDER_SECRET: TEST_PAYMENT_SECRET,
      SSE_COALESCE_MS: '20',
      ...env,
    }),
    clock,
    db,
    live: true,
    logger: false,
  });
  const listener = createPgListener({
    connectionString: testDatabaseUrl(),
    channels: LIVE_CHANNELS,
    onNotification: (channel, payload) => app.live!.onNotification(channel, payload),
    onResync: () => app.live!.onResync(),
    log: quietLog,
    reconnectBaseMs: 50,
  });
  await listener.start();
  await app.listen({ host: '127.0.0.1', port: 0 });
  const { port } = app.server.address() as { port: number };
  return {
    app,
    listener,
    url: `http://127.0.0.1:${port}`,
    stop: async () => {
      await app.close();
      await listener.stop();
    },
  };
}

export interface SseEvent {
  event: string;
  data: Record<string, unknown>;
}

/**
 * A minimal SSE test client over fetch. It collects events and comments, can wait for an
 * event with a timeout, and always closes the stream itself (close()).
 */
export interface SseClient {
  status: number;
  events: SseEvent[];
  comments: string[];
  ended: Promise<void>;
  waitFor(match: (e: SseEvent) => boolean, timeoutMs?: number): Promise<SseEvent>;
  close(): void;
}

export async function openSse(url: string, headers: Record<string, string> = {}): Promise<SseClient> {
  const controller = new AbortController();
  const res = await fetch(`${url}/api/events`, { headers, signal: controller.signal });
  const events: SseEvent[] = [];
  const comments: string[] = [];
  const waiters: Array<() => void> = [];
  const notify = () => waiters.splice(0).forEach((w) => w());

  let ended: Promise<void> = Promise.resolve();
  if (res.status === 200 && res.body) {
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    ended = (async () => {
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let cut: number;
          while ((cut = buffer.indexOf('\n\n')) >= 0) {
            const block = buffer.slice(0, cut);
            buffer = buffer.slice(cut + 2);
            let event = 'message';
            let data = '';
            for (const line of block.split('\n')) {
              if (line.startsWith(':')) comments.push(line.slice(1).trim());
              else if (line.startsWith('event: ')) event = line.slice(7);
              else if (line.startsWith('data: ')) data += line.slice(6);
            }
            if (data) events.push({ event, data: JSON.parse(data) as Record<string, unknown> });
            notify();
          }
        }
      } catch {
        // aborted by close()
      } finally {
        notify();
      }
    })();
  } else {
    await res.body?.cancel();
  }

  return {
    status: res.status,
    events,
    comments,
    ended,
    waitFor(match, timeoutMs = 3_000) {
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`SSE event not received within ${timeoutMs} ms`)), timeoutMs);
        const check = () => {
          const found = events.find(match);
          if (found) {
            clearTimeout(timer);
            resolve(found);
          } else waiters.push(check);
        };
        check();
      });
    },
    close: () => controller.abort(),
  };
}
