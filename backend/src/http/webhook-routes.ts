import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Clock } from '../clock.js';
import type { Config } from '../config.js';
import type { Db } from '../db/pool.js';
import { SIGNATURE_HEADER, verifyWebhookSignature } from '../payments/signing.js';
import {
  AmountMismatchError,
  EventIdConflictError,
  handlePaymentWebhook,
  UnknownPaymentError,
} from '../payments/webhook.js';

/**
 * Body sent by the payment provider. Only the two statuses we know are accepted.
 * Extra fields are ignored (providers add fields over time); missing or invalid required
 * fields reject the whole request before any database work.
 */
const webhookBody = z.object({
  event_id: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/, 'must be 1-100 characters: letters, digits, _ or -'),
  payment_id: z.uuid(),
  status: z.enum(['succeeded', 'failed']),
  amount_cents: z.number().int().positive(),
});

// A webhook is a few hundred bytes; anything bigger is not from our provider.
const WEBHOOK_BODY_LIMIT_BYTES = 16 * 1024;

export function registerWebhookRoutes(app: FastifyInstance, deps: { db: Db; clock: Clock; config: Config }): void {
  // Encapsulated scope: here JSON bodies are kept as raw bytes, because the signature is
  // computed over the exact bytes the provider sent. Re-serialising parsed JSON would not
  // reproduce them. Other routes keep the normal JSON parser.
  app.register(async (scope) => {
    scope.removeContentTypeParser('application/json');
    scope.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_req, body, done) => done(null, body));

    scope.post('/api/webhooks/payments', { bodyLimit: WEBHOOK_BODY_LIMIT_BYTES }, async (request, reply) => {
      const raw = request.body as Buffer;

      // 1. Authenticate before reading anything. 401 and nothing written otherwise.
      const header = request.headers[SIGNATURE_HEADER];
      const signature = verifyWebhookSignature(
        deps.config.paymentProviderSecret,
        typeof header === 'string' ? header : undefined,
        raw,
        deps.clock.now(),
        deps.config.webhookToleranceSeconds,
      );
      if (!signature.ok) {
        request.log.warn({ reason: signature.reason }, 'payment webhook rejected: bad signature');
        return reply.code(401).send({ error: 'INVALID_SIGNATURE' });
      }

      // 2. Only then parse and validate.
      let json: unknown;
      try {
        json = JSON.parse(raw.toString('utf8'));
      } catch {
        request.log.warn('payment webhook rejected: body is not valid JSON');
        return reply.code(400).send({ error: 'MALFORMED_BODY' });
      }
      const parsed = webhookBody.safeParse(json);
      if (!parsed.success) {
        const issues = parsed.error.issues.map((i) => ({ field: i.path.join('.') || '(body)', message: i.message }));
        request.log.warn({ issues }, 'payment webhook rejected: invalid body');
        return reply.code(400).send({ error: 'INVALID_WEBHOOK', issues });
      }
      const b = parsed.data;
      const event = { eventId: b.event_id, paymentId: b.payment_id, status: b.status, amountCents: b.amount_cents };

      // 3. Apply.
      try {
        const result = await handlePaymentWebhook(deps, event, json);
        request.log.info({ ...event, ...result }, 'payment webhook processed');
        // 200 for duplicates too: the provider must stop redelivering.
        return reply.code(200).send(result);
      } catch (err) {
        if (err instanceof UnknownPaymentError) {
          request.log.warn(event, 'payment webhook rejected: unknown payment');
          return reply.code(404).send({ error: 'UNKNOWN_PAYMENT' });
        }
        if (err instanceof AmountMismatchError) {
          // Error level: with a valid signature this means a tampered amount or a provider bug.
          request.log.error(
            { ...event, expectedCents: err.expectedCents },
            'payment webhook rejected: amount does not match the payment',
          );
          return reply.code(422).send({ error: 'AMOUNT_MISMATCH' });
        }
        if (err instanceof EventIdConflictError) {
          request.log.warn(event, 'payment webhook rejected: event id reused for another payment');
          return reply.code(409).send({ error: 'EVENT_ID_CONFLICT' });
        }
        throw err; // 500 via the app error handler; the provider will retry.
      }
    });
  });
}
