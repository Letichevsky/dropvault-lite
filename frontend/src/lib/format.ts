/*
 * Every date, time and number shown in the UI is formatted here, in English (the UI's
 * language), whatever the browser's language is. Times stay in the player's own time zone.
 * ESLint forbids Intl formatters and toLocale*String outside this file.
 */

export const LOCALE = 'en-US';

const dateTime = new Intl.DateTimeFormat(LOCALE, { dateStyle: 'medium', timeStyle: 'short' });
const timeOnly = new Intl.DateTimeFormat(LOCALE, { timeStyle: 'short' });
const money = new Intl.NumberFormat(LOCALE, { style: 'currency', currency: 'USD' });
const integer = new Intl.NumberFormat(LOCALE);

/** "Dec 10, 2026, 6:30 PM" */
export const formatDateTime = (d: Date) => dateTime.format(d);
/** "6:30 PM" */
export const formatTime = (d: Date) => timeOnly.format(d);
/** "$49.99" */
export const formatPrice = (cents: number) => money.format(cents / 100);
/** "14,000" */
export const formatCoins = (n: number) => integer.format(n);
