import { describe, expect, it } from 'vitest';
import { FakeClock } from '../src/clock.js';

describe('FakeClock', () => {
  const start = new Date('2026-12-10T12:00:00.000Z');

  it('returns the start time until advanced', () => {
    const clock = new FakeClock(start);
    expect(clock.now().toISOString()).toBe(start.toISOString());
  });

  it('advances only when told to', () => {
    const clock = new FakeClock(start);
    clock.advanceMinutes(5);
    expect(clock.now().toISOString()).toBe('2026-12-10T12:05:00.000Z');
  });

  it('returns copies that cannot mutate the clock', () => {
    const clock = new FakeClock(start);
    clock.now().setFullYear(2000);
    expect(clock.now().toISOString()).toBe(start.toISOString());
  });

  it('refuses to move backwards', () => {
    const clock = new FakeClock(start);
    expect(() => clock.advanceMs(-1)).toThrow();
  });
});
