import { randomUUID } from 'node:crypto';
import formbody from '@fastify/formbody';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyServerOptions } from 'fastify';
import { z } from 'zod';
import type { ProviderConfig } from './config.js';
import type { WebhookEvent } from './delivery.js';
import { messagePage, payPage } from './page.js';

export interface ProviderDeps {
  config: ProviderConfig;
  /** Sends the webhook in the background. Injected so tests can capture events. */
  sendWebhook: (event: WebhookEvent) => void;
  logger?: FastifyServerOptions['logger'];
}

const paymentId = z.uuid();
const payQuery = z.object({
  amount_cents: z.coerce.number().int().positive().max(100_000_000),
  description: z.string().min(1).max(200),
  return_url: z.url(),
});
const payForm = z.object({
  // succeeded_twice is a demo tool: a success whose webhook is delivered twice.
  outcome: z.enum(['succeeded', 'failed', 'succeeded_twice']),
  return_url: z.url(),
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
 * GET  /pay/:paymentId  shows the pay page (amount, description, Succeed / Fail).
 * POST /pay/:paymentId  records the outcome, sends the webhook in the background and
 *                       redirects the browser back to the store. The redirect carries the
 *                       outcome for display only: the store confirms nothing from it.
 *
 * Like a real provider it lets a failed payment be retried, but an intent succeeds at most
 * once. That state lives in memory: this is a mock, and the merchant does not rely on it
 * (its webhook handling is idempotent on its own).
 */
export function buildProviderApp(deps: ProviderDeps): FastifyInstance {
  const app = Fastify({ logger: deps.logger ?? process.env.NODE_ENV !== 'test' });
  app.register(formbody);
  app.addHook('onSend', async (_req, reply) => {
    reply.headers(SECURITY_HEADERS);
  });

  const succeeded = new Set<string>();
  const isAllowedReturn = (url: string) => deps.config.allowedReturnOrigins.includes(new URL(url).origin);

  const html = (reply: FastifyReply, status: number, body: string) =>
    reply.code(status).type('text/html; charset=utf-8').send(body);

  app.get<{ Params: { paymentId: string } }>('/pay/:paymentId', async (request, reply) => {
    const id = paymentId.safeParse(request.params.paymentId);
    const q = payQuery.safeParse(request.query);
    if (!id.success || !q.success) return html(reply, 400, messagePage('Invalid payment link', 'This payment link is not valid.'));
    if (!isAllowedReturn(q.data.return_url)) {
      request.log.warn({ returnUrl: q.data.return_url }, 'pay page refused: return URL not allowed');
      return html(reply, 400, messagePage('Invalid payment link', 'The return address is not allowed.'));
    }
    if (succeeded.has(id.data)) {
      return html(reply, 409, messagePage('Already paid', 'This payment has already succeeded.', q.data.return_url));
    }
    return html(
      reply,
      200,
      payPage({
        paymentId: id.data,
        amountCents: q.data.amount_cents,
        description: q.data.description,
        returnUrl: q.data.return_url,
      }),
    );
  });

  app.post<{ Params: { paymentId: string } }>('/pay/:paymentId', async (request, reply) => {
    const id = paymentId.safeParse(request.params.paymentId);
    // The form's hidden fields come back from the browser: validate them again.
    const form = payForm.safeParse(request.body);
    if (!id.success || !form.success || !isAllowedReturn(form.data.return_url)) {
      return html(reply, 400, messagePage('Invalid payment', 'This payment request is not valid.'));
    }
    const { outcome, return_url: returnUrl } = form.data;
    const status = outcome === 'failed' ? 'failed' : 'succeeded';
    const deliveries = outcome === 'succeeded_twice' ? 2 : 1;

    if (succeeded.has(id.data)) {
      return html(reply, 409, messagePage('Already paid', 'This payment has already succeeded.', returnUrl));
    }
    if (status === 'succeeded') succeeded.add(id.data);

    // One event; the demo button delivers the very same event (same event_id) twice.
    const event: WebhookEvent = { event_id: `evt_${randomUUID()}`, payment_id: id.data, status };
    for (let i = 0; i < deliveries; i++) deps.sendWebhook(event);
    request.log.info({ ...event, deliveries }, 'payment outcome recorded, webhook queued');

    const back = new URL(returnUrl);
    back.searchParams.set('payment_id', id.data);
    back.searchParams.set('redirect_status', status);
    return reply.redirect(back.toString(), 303);
  });

  app.get('/health', async () => ({ status: 'ok' }));

  return app;
}
