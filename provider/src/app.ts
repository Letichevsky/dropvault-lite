import { randomUUID } from 'node:crypto';
import formbody from '@fastify/formbody';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyServerOptions } from 'fastify';
import { z } from 'zod';
import type { ProviderConfig } from './config.js';
import type { WebhookEvent } from './delivery.js';
import { messagePage, payPage } from './page.js';
import { verifyPayLink, type PayLinkParams } from './signing.js';

export interface ProviderDeps {
  config: ProviderConfig;
  /** Sends the webhook in the background. Injected so tests can capture events. */
  sendWebhook: (event: WebhookEvent) => void;
  /** Current time, for link expiry. Injected so tests control it. */
  now?: () => Date;
  logger?: FastifyServerOptions['logger'];
}

const paymentId = z.uuid();
// Every field of the link, as the store signed it. Same shape in the query string (GET)
// and in the form's hidden fields (POST): both come from the browser, both are re-verified.
const signedLink = z.object({
  amount_cents: z.coerce.number().int().positive().max(100_000_000),
  description: z.string().min(1).max(200),
  return_url: z.url(),
  expires: z.coerce.number().int().positive(),
  sig: z.string().regex(/^[0-9a-f]{64}$/),
});
const payForm = signedLink.extend({
  // succeeded_twice is a demo tool: a success whose webhook is delivered twice.
  outcome: z.enum(['succeeded', 'failed', 'succeeded_twice']),
});

const SECURITY_HEADERS = {
  // The pages need no scripts, frames or third-party resources.
  'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
};

/**
 * Mock payment provider.
 *
 * GET  /pay/:paymentId  verifies the store's signed link and shows the pay page.
 * POST /pay/:paymentId  re-verifies the link, records the outcome, sends a signed webhook
 *                       carrying the charged amount in the background and redirects the
 *                       browser back to the store. The redirect is for display only.
 *
 * A failed payment can be retried, but an intent succeeds at most once. That state lives
 * in memory: this is a mock, and the store does not rely on it.
 */
export function buildProviderApp(deps: ProviderDeps): FastifyInstance {
  const app = Fastify({ logger: deps.logger ?? process.env.NODE_ENV !== 'test' });
  const now = deps.now ?? (() => new Date());
  app.register(formbody);
  app.addHook('onSend', async (_req, reply) => {
    reply.headers(SECURITY_HEADERS);
  });

  const succeeded = new Set<string>();
  const html = (reply: FastifyReply, status: number, body: string) =>
    reply.code(status).type('text/html; charset=utf-8').send(body);

  type LinkCheck = { ok: true; link: PayLinkParams } | { ok: false; status: number; title: string; message: string };

  /** Signature first (nothing in an unsigned link is trusted), then expiry, then return origin. */
  function checkLink(id: string, data: z.infer<typeof signedLink>): LinkCheck {
    const link: PayLinkParams = {
      paymentId: id,
      amountCents: data.amount_cents,
      description: data.description,
      returnUrl: data.return_url,
      expires: data.expires,
    };
    if (!verifyPayLink(deps.config.secret, link, data.sig)) {
      return { ok: false, status: 400, title: 'Invalid payment link', message: 'This payment link has been altered.' };
    }
    if (now().getTime() / 1000 > link.expires) {
      return { ok: false, status: 410, title: 'Link expired', message: 'This payment link has expired.' };
    }
    if (!deps.config.allowedReturnOrigins.includes(new URL(link.returnUrl).origin)) {
      return { ok: false, status: 400, title: 'Invalid payment link', message: 'The return address is not allowed.' };
    }
    return { ok: true, link };
  }

  app.get<{ Params: { paymentId: string } }>('/pay/:paymentId', async (request, reply) => {
    const id = paymentId.safeParse(request.params.paymentId);
    const q = signedLink.safeParse(request.query);
    if (!id.success || !q.success) return html(reply, 400, messagePage('Invalid payment link', 'This payment link is not valid.'));
    const check = checkLink(id.data, q.data);
    if (!check.ok) {
      request.log.warn({ paymentId: id.data, reason: check.title }, 'pay page refused');
      return html(reply, check.status, messagePage(check.title, check.message));
    }
    if (succeeded.has(id.data)) {
      return html(reply, 409, messagePage('Already paid', 'This payment has already succeeded.', check.link.returnUrl));
    }
    return html(reply, 200, payPage({ ...check.link, sig: q.data.sig }));
  });

  app.post<{ Params: { paymentId: string } }>('/pay/:paymentId', async (request, reply) => {
    const id = paymentId.safeParse(request.params.paymentId);
    const form = payForm.safeParse(request.body);
    if (!id.success || !form.success) return html(reply, 400, messagePage('Invalid payment', 'This payment request is not valid.'));
    // The hidden fields came back from the browser: verify the signature again.
    const check = checkLink(id.data, form.data);
    if (!check.ok) {
      request.log.warn({ paymentId: id.data, reason: check.title }, 'payment refused');
      return html(reply, check.status, messagePage(check.title, check.message));
    }
    const { link } = check;
    const status = form.data.outcome === 'failed' ? 'failed' : 'succeeded';
    const deliveries = form.data.outcome === 'succeeded_twice' ? 2 : 1;

    if (succeeded.has(id.data)) {
      return html(reply, 409, messagePage('Already paid', 'This payment has already succeeded.', link.returnUrl));
    }
    if (status === 'succeeded') succeeded.add(id.data);

    // One event carrying the amount from the verified link; the demo button delivers the
    // very same event (same event_id) twice.
    const event: WebhookEvent = {
      event_id: `evt_${randomUUID()}`,
      payment_id: id.data,
      status,
      amount_cents: link.amountCents,
    };
    for (let i = 0; i < deliveries; i++) deps.sendWebhook(event);
    request.log.info({ ...event, deliveries }, 'payment outcome recorded, webhook queued');

    const back = new URL(link.returnUrl);
    back.searchParams.set('payment_id', id.data);
    back.searchParams.set('redirect_status', status);
    return reply.redirect(back.toString(), 303);
  });

  app.get('/health', async () => ({ status: 'ok' }));

  return app;
}
