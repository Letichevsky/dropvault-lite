import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Clock } from '../clock.js';
import type { Db } from '../db/pool.js';
import { EventIdConflictError, handlePaymentWebhook, UnknownPaymentError } from '../payments/webhook.js';

/**
 * Body sent by the payment provider. Only the two statuses we know are accepted.
 * Extra fields are ignored (providers add fields over time); missing or invalid required
 * fields reject the whole request before any database work.
 */
const webhookBody = z.object({
  event_id: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/, 'must be 1-100 characters: letters, digits, _ or -'),
  payment_id: z.uuid(),
  status: z.enum(['succeeded', 'failed']),
});

// A webhook is a few hundred bytes; anything bigger is not from our provider.
const WEBHOOK_BODY_LIMIT_BYTES = 16 * 1024;

export function registerWebhookRoutes(app: FastifyInstance, deps: { db: Db; clock: Clock }): void {
  app.post('/api/webhooks/payments', { bodyLimit: WEBHOOK_BODY_LIMIT_BYTES }, async (request, reply) => {
    const parsed = webhookBody.safeParse(request.body);
    if (!parsed.success) {
      const issues = parsed.error.issues.map((i) => ({ field: i.path.join('.') || '(body)', message: i.message }));
      request.log.warn({ issues }, 'payment webhook rejected: invalid body');
      return reply.code(400).send({ error: 'INVALID_WEBHOOK', issues });
    }
    const body = parsed.data;
    const event = { eventId: body.event_id, paymentId: body.payment_id, status: body.status };

    try {
      const result = await handlePaymentWebhook(deps, event, request.body);
      request.log.info({ ...event, ...result }, 'payment webhook processed');
      // 200 for duplicates too: the provider must stop redelivering.
      return reply.code(200).send(result);
    } catch (err) {
      if (err instanceof UnknownPaymentError) {
        request.log.warn(event, 'payment webhook rejected: unknown payment');
        return reply.code(404).send({ error: 'UNKNOWN_PAYMENT' });
      }
      if (err instanceof EventIdConflictError) {
        request.log.warn(event, 'payment webhook rejected: event id reused for another payment');
        return reply.code(409).send({ error: 'EVENT_ID_CONFLICT' });
      }
      throw err; // 500 via the app error handler; the provider will retry.
    }
  });
}
