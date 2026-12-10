import { afterEach, describe, expect, it, vi } from 'vitest';

/** Spaces normalised: newer ICU puts a narrow no-break space before AM/PM. */
const plain = (s: string) => s.replace(/\s/g, ' ');

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('dates and numbers are English whatever the browser language', () => {
  it('a browser whose default locale is Russian still gets "Dec 10, 2026, 6:30 PM"', async () => {
    // Make the default (undefined) locale Russian, as in the reviewer's browser.
    const Real = Intl.DateTimeFormat;
    const RussianDefault = function (locales?: string | string[], options?: Intl.DateTimeFormatOptions) {
      return new Real(locales ?? 'ru-RU', options);
    } as unknown as typeof Intl.DateTimeFormat;
    vi.stubGlobal('Intl', Object.assign(Object.create(Intl), { DateTimeFormat: RussianDefault }));
    expect(new Intl.DateTimeFormat(undefined, { month: 'short' }).format(new Date(2026, 11, 10))).toMatch(/дек/);

    vi.resetModules();
    const f = await import('../src/lib/format');
    const at = new Date(2026, 11, 10, 18, 30); // local time: the player's own time zone
    expect(plain(f.formatDateTime(at))).toBe('Dec 10, 2026, 6:30 PM');
    expect(plain(f.formatTime(at))).toBe('6:30 PM');
    expect(f.formatPrice(4999)).toBe('$49.99');
    expect(f.formatCoins(14000)).toBe('14,000');
  });
});
