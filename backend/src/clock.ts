/**
 * Single source of business time for the backend.
 *
 * Every piece of logic that needs "now" (drop opening, reservation expiry, webhook
 * handling) receives a Clock and passes its value into SQL as a parameter. SQL never
 * calls NOW(). This makes time-dependent behaviour deterministic in tests.
 */
export interface Clock {
  now(): Date;
}

/** Real wall-clock time. The only production implementation. */
export class SystemClock implements Clock {
  now(): Date {
    return new Date();
  }
}

/** Controllable clock for tests: time moves only when the test moves it. */
export class FakeClock implements Clock {
  private current: number;

  constructor(start: Date) {
    this.current = start.getTime();
  }

  now(): Date {
    // Return a copy so callers cannot mutate the clock's state.
    return new Date(this.current);
  }

  advanceMs(ms: number): void {
    if (ms < 0) throw new Error('FakeClock cannot move backwards');
    this.current += ms;
  }

  advanceMinutes(minutes: number): void {
    this.advanceMs(minutes * 60_000);
  }

  set(date: Date): void {
    this.current = date.getTime();
  }
}
