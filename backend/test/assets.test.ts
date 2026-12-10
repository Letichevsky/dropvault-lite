import { describe, expect, it } from 'vitest';
import { assetUrl } from '../src/assets.js';

describe('assetUrl', () => {
  it('keeps the path relative when no base URL is set', () => {
    expect(assetUrl('', '/images/offers/a.jpg')).toBe('/images/offers/a.jpg');
  });

  it('prefixes the CDN origin when set', () => {
    expect(assetUrl('https://cdn.example.com', '/images/offers/a.jpg')).toBe('https://cdn.example.com/images/offers/a.jpg');
  });

  it('keeps a missing image missing', () => {
    expect(assetUrl('https://cdn.example.com', null)).toBeNull();
  });
});
