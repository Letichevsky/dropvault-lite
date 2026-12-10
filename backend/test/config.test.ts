import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';

describe('loadConfig', () => {
  const base = { DATABASE_URL: 'postgres://u:p@localhost:5432/db' };

  it('defaults the reservation window to 5 minutes', () => {
    expect(loadConfig(base).reservationTtlMinutes).toBe(5);
  });

  it('reads the reservation window from the environment', () => {
    expect(loadConfig({ ...base, RESERVATION_TTL_MINUTES: '2' }).reservationTtlMinutes).toBe(2);
  });

  it('rejects an invalid reservation window', () => {
    expect(() => loadConfig({ ...base, RESERVATION_TTL_MINUTES: '0' })).toThrow(/RESERVATION_TTL_MINUTES/);
  });

  it('requires DATABASE_URL', () => {
    expect(() => loadConfig({})).toThrow(/DATABASE_URL/);
  });
});
