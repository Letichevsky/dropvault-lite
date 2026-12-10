import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';

describe('loadConfig', () => {
  const base = {
    DATABASE_URL: 'postgres://u:p@localhost:5432/db',
    PAYMENT_PROVIDER_SECRET: 'x'.repeat(32),
  };

  it('defaults the reservation window to 5 minutes', () => {
    expect(loadConfig(base).reservationTtlMinutes).toBe(5);
  });

  it('reads the reservation window from the environment', () => {
    expect(loadConfig({ ...base, RESERVATION_TTL_MINUTES: '2' }).reservationTtlMinutes).toBe(2);
  });

  it('rejects an invalid reservation window', () => {
    expect(() => loadConfig({ ...base, RESERVATION_TTL_MINUTES: '0' })).toThrow(/RESERVATION_TTL_MINUTES/);
  });

  it('uses bounded DB pool defaults and reads overrides', () => {
    expect(loadConfig(base).dbPool).toEqual({
      max: 10,
      connectionTimeoutMs: 5_000,
      statementTimeoutMs: 10_000,
      queryTimeoutMs: 15_000,
      idleInTransactionTimeoutMs: 15_000,
    });
    expect(loadConfig({ ...base, DB_POOL_MAX: '25' }).dbPool.max).toBe(25);
    expect(() => loadConfig({ ...base, DB_POOL_MAX: '0' })).toThrow(/DB_POOL_MAX/);
  });

  it('defaults the sweeper interval to 5 seconds', () => {
    expect(loadConfig(base).sweeperIntervalMs).toBe(5_000);
  });

  it('keeps asset URLs relative by default and accepts a CDN origin', () => {
    expect(loadConfig(base).assetsBaseUrl).toBe('');
    expect(loadConfig({ ...base, ASSETS_BASE_URL: 'https://cdn.example.com' }).assetsBaseUrl).toBe(
      'https://cdn.example.com',
    );
    expect(loadConfig({ ...base, ASSETS_BASE_URL: 'https://cdn.example.com/drops' }).assetsBaseUrl).toBe(
      'https://cdn.example.com/drops',
    );
  });

  it('rejects an asset base URL that is not a clean http(s) origin', () => {
    for (const bad of ['cdn.example.com', 'https://cdn.example.com/', 'javascript:alert(1)', 'ftp://x.com']) {
      expect(() => loadConfig({ ...base, ASSETS_BASE_URL: bad })).toThrow(/ASSETS_BASE_URL/);
    }
  });

  it('requires a payment provider secret of at least 32 characters (no unauthenticated webhooks)', () => {
    expect(() => loadConfig({ DATABASE_URL: base.DATABASE_URL })).toThrow(/PAYMENT_PROVIDER_SECRET/);
    expect(() => loadConfig({ ...base, PAYMENT_PROVIDER_SECRET: 'short' })).toThrow(/PAYMENT_PROVIDER_SECRET/);
  });

  it('TRUST_PROXY: off by default, addresses or named ranges as given', () => {
    expect(loadConfig(base).trustProxy).toBe(false);
    expect(loadConfig({ ...base, TRUST_PROXY: 'uniquelocal' }).trustProxy).toBe('uniquelocal');
  });

  it('requires DATABASE_URL', () => {
    expect(() => loadConfig({})).toThrow(/DATABASE_URL/);
  });
});
