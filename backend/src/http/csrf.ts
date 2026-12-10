import type { FastifyReply, FastifyRequest } from 'fastify';

/*
 * CSRF protection for the cookie session.
 *
 * Needed: the session is a cookie, so a malicious page could try to make the player's
 * browser send a state-changing request (reserve, checkout, logout, login CSRF).
 *
 * Layers:
 *  1. SameSite=Lax cookie: browsers do not attach it to cross-site POST/fetch requests.
 *  2. JSON-only API: a cross-site HTML form cannot send application/json, and a fetch
 *     with that content type needs a CORS preflight, which this API never grants.
 *  3. This check (OWASP "verify origin with standard headers" + Fetch Metadata): an unsafe
 *     request (POST, PUT, PATCH, DELETE) from a browser must come from our own origin.
 *     - Sec-Fetch-Site (sent by all current browsers) must be same-origin or none
 *       (none = typed URL / bookmark). same-site is rejected too: a sibling subdomain is
 *       not trusted.
 *     - Otherwise Origin, if present, must equal APP_ORIGIN.
 *     - A request with neither header is not from a browser (curl, server-to-server), so it
 *       cannot carry a victim's cookies: allowed.
 * No CSRF token is needed: tokens defend the same threat, and these headers cannot be
 * forged by a cross-site page. Reads (GET) never change state, so they are not checked.
 *
 * The payment webhook is exempt from this check: it is server-to-server and uses no cookie,
 * so CSRF does not apply. It is authenticated separately and mandatorily: an HMAC-SHA256
 * signature over its raw body and a timestamp (see payments/signing.ts). Knowing a payment
 * id is not enough to send one.
 */

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const EXEMPT_PREFIXES = ['/api/webhooks/'];

export function csrfGuard(appOrigin: string) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    if (SAFE_METHODS.has(request.method)) return;
    if (EXEMPT_PREFIXES.some((p) => request.url.startsWith(p))) return;

    const fetchSite = request.headers['sec-fetch-site'];
    const origin = request.headers.origin;
    const crossSite =
      (typeof fetchSite === 'string' && fetchSite !== 'same-origin' && fetchSite !== 'none') ||
      (typeof origin === 'string' && origin !== appOrigin);

    if (crossSite) {
      request.log.warn({ method: request.method, url: request.url, origin, fetchSite }, 'request rejected: cross-site');
      return reply.code(403).send({ error: 'CROSS_SITE_REQUEST_REJECTED' });
    }
  };
}
