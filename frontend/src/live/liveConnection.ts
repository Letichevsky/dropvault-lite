import { parseLiveEvent, type LiveEvent } from '../api/schemas';

/*
 * The browser side of GET /api/events, independent of React.
 *
 * - EventSource reconnects by itself after a dropped stream (it uses the server's
 *   `retry: 3000`). But if a (re)connect gets a non-200 answer (429/503 when the server is at
 *   its stream limit, or the server is down) it gives up for good (readyState CLOSED). Then
 *   this wrapper reconnects with exponential backoff and jitter.
 * - Every event is parsed with its schema; malformed or unknown events are dropped.
 * - While the tab is hidden for longer than hiddenCloseMs the stream is closed, so idle tabs
 *   do not hold server connections; it reopens when the tab is visible again (the server's
 *   `hello` then makes the app re-fetch, so nothing missed while closed is lost).
 * - restart() is used when the session changes (login, logout): a new stream carries the
 *   new cookie and is bound to the new session on the server.
 */

export type LiveStatus = 'connecting' | 'connected' | 'reconnecting' | 'paused';

export interface LiveConnectionOptions {
  url?: string;
  onEvent: (event: LiveEvent) => void;
  onStatus: (status: LiveStatus) => void;
  EventSourceImpl?: typeof EventSource;
  backoffBaseMs?: number;
  backoffMaxMs?: number;
  hiddenCloseMs?: number;
  random?: () => number;
  doc?: Pick<Document, 'visibilityState' | 'addEventListener' | 'removeEventListener'>;
}

export interface LiveConnection {
  start(): void;
  stop(): void;
  restart(): void;
}

const EVENT_TYPES = ['hello', 'resync', 'stock', 'payment', 'offer'] as const;

export function createLiveConnection(opts: LiveConnectionOptions): LiveConnection {
  const url = opts.url ?? '/api/events';
  const ES = opts.EventSourceImpl ?? EventSource;
  const base = opts.backoffBaseMs ?? 1_000;
  const max = opts.backoffMaxMs ?? 30_000;
  const hiddenCloseMs = opts.hiddenCloseMs ?? 60_000;
  const random = opts.random ?? Math.random;
  const doc = opts.doc ?? (typeof document !== 'undefined' ? document : undefined);

  let source: EventSource | null = null;
  let attempts = 0;
  let running = false;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let hiddenTimer: ReturnType<typeof setTimeout> | undefined;

  const setStatus = (s: LiveStatus) => opts.onStatus(s);

  function open(): void {
    close();
    setStatus(attempts === 0 ? 'connecting' : 'reconnecting');
    const es = new ES(url);
    source = es;
    es.onopen = () => {
      attempts = 0;
      setStatus('connected');
    };
    es.onerror = () => {
      if (source !== es) return;
      if (es.readyState === ES.CLOSED) {
        // The browser gave up (non-200 answer): retry ourselves, with backoff.
        scheduleRetry();
      } else {
        // The browser is reconnecting on its own.
        setStatus('reconnecting');
      }
    };
    for (const type of EVENT_TYPES) {
      es.addEventListener(type, (msg) => {
        const event = parseLiveEvent(type, (msg as MessageEvent<string>).data);
        if (event) opts.onEvent(event);
        else console.warn(`Dropped a malformed live event: ${type}`);
      });
    }
  }

  function close(): void {
    clearTimeout(retryTimer);
    retryTimer = undefined;
    if (source) {
      source.onopen = null;
      source.onerror = null;
      source.close();
      source = null;
    }
  }

  function scheduleRetry(): void {
    close();
    setStatus('reconnecting');
    const ceiling = Math.min(max, base * 2 ** attempts);
    attempts++;
    // Full jitter: many tabs dropped at once (a server restart) do not all come back at once.
    const delay = Math.round(ceiling / 2 + (random() * ceiling) / 2);
    retryTimer = setTimeout(() => {
      if (running) open();
    }, delay);
  }

  function onVisibility(): void {
    if (!running || !doc) return;
    if (doc.visibilityState === 'hidden') {
      hiddenTimer = setTimeout(() => {
        close();
        setStatus('paused');
      }, hiddenCloseMs);
    } else {
      clearTimeout(hiddenTimer);
      hiddenTimer = undefined;
      if (!source && !retryTimer) {
        attempts = 0;
        open();
      }
    }
  }

  return {
    start() {
      if (running) return;
      running = true;
      attempts = 0;
      doc?.addEventListener('visibilitychange', onVisibility);
      open();
    },
    stop() {
      running = false;
      clearTimeout(hiddenTimer);
      doc?.removeEventListener('visibilitychange', onVisibility);
      close();
    },
    restart() {
      this.stop();
      this.start();
    },
  };
}
