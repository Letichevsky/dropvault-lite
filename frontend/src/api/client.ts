import type { z } from 'zod';
import { localNow, syncServerClock } from '../lib/serverClock';
import { errorBodySchema } from './schemas';

/**
 * Error from the API with the server's error code (SOLD_OUT, NOT_OPEN, ...), or one of:
 * NETWORK (no response), BAD_RESPONSE (a response that does not match its contract),
 * HTTP_<status> (an error without a code).
 */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly details: {
      retryAfterSeconds?: number;
      reservationId?: string;
      remaining?: number;
      message?: string;
      issues?: Array<{ field: string; message: string }>;
    } = {},
  ) {
    super(`${status} ${code}`);
    this.name = 'ApiError';
  }
}

export interface RequestOptions {
  method?: 'GET' | 'POST';
  body?: unknown;
  signal?: AbortSignal;
}

/**
 * Calls the API on the same origin (nginx proxies /api), so the session cookie is sent and
 * the CSRF origin check passes. Every successful body is parsed with its schema; serverTime,
 * when present, also syncs the server clock.
 */
export async function apiRequest<S extends z.ZodType>(
  path: string,
  schema: S,
  options: RequestOptions = {},
): Promise<z.infer<S>> {
  const sentAt = localNow();
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method: options.method ?? 'GET',
      credentials: 'same-origin',
      headers: {
        accept: 'application/json',
        ...(options.body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: options.signal,
    });
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
    throw new ApiError(0, 'NETWORK');
  }
  const receivedAt = localNow();

  const text = await res.text();
  let json: unknown = null;
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
  }

  if (!res.ok) {
    const body = errorBodySchema.safeParse(json);
    const retryAfter = Number(res.headers.get('retry-after'));
    throw new ApiError(res.status, body.success ? body.data.error : `HTTP_${res.status}`, {
      retryAfterSeconds: Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : undefined,
      reservationId: body.success ? body.data.reservationId : undefined,
      remaining: body.success ? body.data.remaining : undefined,
      message: body.success ? body.data.message : undefined,
      issues: body.success ? body.data.issues : undefined,
    });
  }

  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    console.error(`Response of ${path} does not match its contract`, parsed.error.issues);
    throw new ApiError(res.status, 'BAD_RESPONSE');
  }
  const data = parsed.data as { serverTime?: unknown };
  if (data && data.serverTime instanceof Date) syncServerClock(data.serverTime, sentAt, receivedAt);
  return parsed.data;
}
