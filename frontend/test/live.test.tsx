import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetServerClock } from '../src/lib/serverClock';
import { useHasPassed } from '../src/lib/ticker';
import { createLiveConnection, type LiveStatus } from '../src/live/liveConnection';
import { KeyedStore, liveStock, useLiveStock } from '../src/live/stockStore';
import { Countdown } from '../src/ui/Countdown';
import { FakeEventSource } from './fakeEventSource';

const ID_A = '6f1c2a54-3b1e-4c8a-9d2f-0a1b2c3d4e5f';
const ID_B = '7f1c2a54-3b1e-4c8a-9d2f-0a1b2c3d4e5f';
const T = '2026-12-10T12:00:00.000Z';

describe('live stock store', () => {
  it('notifies only the subscribers of the key that changed, and only on a real change', () => {
    const store = new KeyedStore<number>();
    const a = vi.fn();
    const b = vi.fn();
    store.subscribe('a', a);
    store.subscribe('b', b);
    store.set('a', 5);
    store.set('a', 5);
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).not.toHaveBeenCalled();
  });

  it('an update re-renders only the card of that offer', () => {
    const renders: Record<string, number> = {};
    const fromList = { available: 10, at: 1_000 };
    function Stock({ id }: { id: string }) {
      renders[id] = (renders[id] ?? 0) + 1;
      return <span data-testid={id}>{useLiveStock(id, fromList)}</span>;
    }
    render(
      <>
        <Stock id={ID_A} />
        <Stock id={ID_B} />
      </>,
    );
    expect(renders).toEqual({ [ID_A]: 1, [ID_B]: 1 });

    act(() => liveStock.update(ID_A, { available: 7, at: 2_000 }));
    expect(screen.getByTestId(ID_A)).toHaveTextContent('7');
    expect(screen.getByTestId(ID_B)).toHaveTextContent('10');
    expect(renders).toEqual({ [ID_A]: 2, [ID_B]: 1 });
    act(() => liveStock.clear());
  });
});

describe('which free-stock value is shown (from review)', () => {
  function Stock({ list }: { list: { available: number; at: number } }) {
    return <span data-testid="stock">{useLiveStock(ID_A, list)}</span>;
  }
  afterEach(() => act(() => liveStock.clear()));

  it('a live event newer than the list wins', () => {
    const { rerender } = render(<Stock list={{ available: 5, at: 1_000 }} />);
    act(() => liveStock.update(ID_A, { available: 3, at: 2_000 }));
    expect(screen.getByTestId('stock')).toHaveTextContent('3');
    rerender(<Stock list={{ available: 5, at: 1_000 }} />);
    expect(screen.getByTestId('stock')).toHaveTextContent('3');
  });

  it('a list re-fetched after the last live event wins (e.g. an expired hold not yet swept)', () => {
    const { rerender } = render(<Stock list={{ available: 3, at: 1_000 }} />);
    act(() => liveStock.update(ID_A, { available: 3, at: 2_000 }));
    // The list is re-fetched later; it already counts the expired reservation's units as free.
    rerender(<Stock list={{ available: 5, at: 3_000 }} />);
    expect(screen.getByTestId('stock')).toHaveTextContent('5');
  });

  it('an older live event never replaces a newer one', () => {
    render(<Stock list={{ available: 9, at: 0 }} />);
    act(() => liveStock.update(ID_A, { available: 2, at: 5_000 }));
    act(() => liveStock.update(ID_A, { available: 7, at: 4_000 })); // arrives late
    expect(screen.getByTestId('stock')).toHaveTextContent('2');
  });
});

describe('ticker and countdown', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(T));
    resetServerClock(() => Date.now());
  });
  afterEach(() => {
    vi.useRealTimers();
    resetServerClock();
  });

  it('counts down every second from server time', () => {
    render(<Countdown target={new Date(Date.parse(T) + 65_000)} label="Opens at" />);
    expect(screen.getByText('1:05')).toBeInTheDocument();
    // The ticker fires just after each server-clock second boundary.
    act(() => vi.advanceTimersByTime(1_010));
    expect(screen.getByText('1:04')).toBeInTheDocument();
  });

  it('is not read out every second: digits are aria-hidden, the spoken text is static', () => {
    const { container } = render(<Countdown target={new Date(Date.parse(T) + 65_000)} label="Opens at" />);
    const digits = container.querySelector('time')!;
    expect(digits).toHaveAttribute('aria-hidden', 'true');
    expect(container.querySelector('[aria-live]')).toBeNull();
    const spoken = container.querySelector('.sr-only')!.textContent;
    act(() => vi.advanceTimersByTime(3_000));
    expect(container.querySelector('.sr-only')!.textContent).toBe(spoken);
  });

  it('a component that only needs "has it opened" re-renders once, when it flips', () => {
    let renders = 0;
    function OpenFlag() {
      renders++;
      return <span>{useHasPassed(new Date(Date.parse(T) + 3_000)) ? 'open' : 'closed'}</span>;
    }
    render(<OpenFlag />);
    act(() => vi.advanceTimersByTime(2_000));
    expect(screen.getByText('closed')).toBeInTheDocument();
    expect(renders).toBe(1);
    act(() => vi.advanceTimersByTime(2_000));
    expect(screen.getByText('open')).toBeInTheDocument();
    expect(renders).toBe(2);
  });
});

describe('live connection', () => {
  let statuses: LiveStatus[];
  let events: unknown[];
  let visibility: DocumentVisibilityState;
  const docListeners = new Set<() => void>();
  const doc = {
    get visibilityState() {
      return visibility;
    },
    addEventListener: (_: string, l: () => void) => docListeners.add(l),
    removeEventListener: (_: string, l: () => void) => docListeners.delete(l),
  } as unknown as Document;

  const created: Array<{ stop(): void }> = [];

  beforeEach(() => {
    vi.useFakeTimers();
    FakeEventSource.reset();
    docListeners.clear();
    statuses = [];
    events = [];
    visibility = 'visible';
  });
  afterEach(() => {
    // Every connection a test created is stopped, so none reacts in the next test.
    for (const c of created.splice(0)) c.stop();
    vi.useRealTimers();
  });

  const connect = () => {
    const c = createLiveConnection({
      onEvent: (e) => events.push(e),
      onStatus: (s) => statuses.push(s),
      EventSourceImpl: FakeEventSource as unknown as typeof EventSource,
      backoffBaseMs: 1_000,
      backoffMaxMs: 8_000,
      hiddenCloseMs: 60_000,
      random: () => 1, // deterministic: the upper end of the jitter range
      doc,
    });
    created.push(c);
    return c;
  };

  it('parses events and drops malformed ones', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    connect().start();
    const es = FakeEventSource.latest();
    es.open();
    es.emit('stock', { offerId: ID_A, available: 2, serverTime: T });
    es.emit('stock', { offerId: 'nope', available: 2, serverTime: T });
    expect(statuses).toEqual(['connecting', 'connected']);
    expect(events).toHaveLength(1);
  });

  it('when the browser gives up (429/503), reconnects with exponential backoff', () => {
    connect().start();
    FakeEventSource.latest().giveUp();
    expect(statuses.at(-1)).toBe('reconnecting');
    expect(FakeEventSource.instances).toHaveLength(1);

    act(() => vi.advanceTimersByTime(999));
    expect(FakeEventSource.instances).toHaveLength(1);
    act(() => vi.advanceTimersByTime(1));
    expect(FakeEventSource.instances).toHaveLength(2);

    FakeEventSource.latest().giveUp(); // second failure: twice the wait
    act(() => vi.advanceTimersByTime(1_999));
    expect(FakeEventSource.instances).toHaveLength(2);
    act(() => vi.advanceTimersByTime(1));
    expect(FakeEventSource.instances).toHaveLength(3);

    FakeEventSource.latest().open();
    expect(statuses.at(-1)).toBe('connected');
  });

  it('leaves transient drops to the browser (no extra EventSource)', () => {
    connect().start();
    FakeEventSource.latest().open();
    FakeEventSource.latest().dropTransient();
    act(() => vi.advanceTimersByTime(60_000));
    expect(FakeEventSource.instances).toHaveLength(1);
    expect(statuses.at(-1)).toBe('reconnecting');
  });

  it('restart (login/logout) closes the old stream and opens a new one', () => {
    const c = connect();
    c.start();
    const first = FakeEventSource.latest();
    c.restart();
    expect(first.readyState).toBe(FakeEventSource.CLOSED);
    expect(FakeEventSource.instances).toHaveLength(2);
  });

  it('closes the stream after the tab has been hidden for a while, and reopens when visible', () => {
    connect().start();
    const first = FakeEventSource.latest();
    first.open();
    visibility = 'hidden';
    docListeners.forEach((l) => l());
    act(() => vi.advanceTimersByTime(59_999));
    expect(first.readyState).toBe(FakeEventSource.OPEN);
    act(() => vi.advanceTimersByTime(1));
    expect(first.readyState).toBe(FakeEventSource.CLOSED);
    expect(statuses.at(-1)).toBe('paused');

    visibility = 'visible';
    docListeners.forEach((l) => l());
    expect(FakeEventSource.instances).toHaveLength(2);
  });

  it('stop() leaves nothing running', () => {
    const c = connect();
    c.start();
    FakeEventSource.latest().giveUp();
    c.stop();
    act(() => vi.advanceTimersByTime(60_000));
    expect(FakeEventSource.instances).toHaveLength(1);
  });
});
