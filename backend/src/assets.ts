/**
 * Builds the public URL of a static asset stored as a root-relative path ("/images/...").
 *
 * With ASSETS_BASE_URL empty (default) URLs stay relative and the frontend serves the
 * files itself. In production the same files would live in object storage (S3, R2)
 * behind a CDN: set ASSETS_BASE_URL to the CDN origin and nothing else changes.
 */
export function assetUrl(baseUrl: string, path: string | null): string | null {
  if (path === null) return null;
  return `${baseUrl}${path}`;
}
