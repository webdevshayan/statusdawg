/**
 * Error envelope (contracts/api.md): every non-2xx body is
 * `{error: {code, message, request_id}}`; the same request_id is logged
 * server-side. Friendly messages only — no stack traces reach users.
 */
import { randomBytes } from 'node:crypto';

export const ERROR_CODES = {
  validation_error: 422,
  unauthorized: 401,
  not_found: 404,
  conflict: 409,
  rate_limited: 429,
  internal: 500,
} as const;

export type ErrorCode = keyof typeof ERROR_CODES;

export interface ApiErrorBody {
  error: { code: ErrorCode; message: string; request_id: string };
}

/** Generate a request id (`req_` + 12 hex chars). */
export function newRequestId(): string {
  return `req_${randomBytes(6).toString('hex')}`;
}

/** Log a line correlated with a request id (security.md §5: never secrets). */
export function logRequest(requestId: string, fields: Record<string, unknown>): void {
  console.log(JSON.stringify({ request_id: requestId, ts: Date.now(), ...fields }));
}

/** Build a JSON error response using the standard envelope. */
export function apiError(
  code: ErrorCode,
  message: string,
  requestId: string = newRequestId(),
  extraHeaders: Record<string, string> = {},
): Response {
  const status = ERROR_CODES[code];
  const body: ApiErrorBody = { error: { code, message, request_id: requestId } };
  logRequest(requestId, { level: 'warn', code, status, msg: message });
  return Response.json(body, {
    status,
    headers: { 'content-type': 'application/json', ...extraHeaders },
  });
}

/** Build a JSON success response. */
export function apiOk(data: unknown, status: number = 200, extraHeaders: Record<string, string> = {}): Response {
  return Response.json(data, {
    status,
    headers: { 'content-type': 'application/json', ...extraHeaders },
  });
}

/** Parse a JSON body; returns undefined on malformed input. */
export async function readJsonBody(request: Request): Promise<Record<string, unknown> | undefined> {
  try {
    const data: unknown = await request.json();
    return typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

/** Client IP for rate limiting: first x-forwarded-for entry, else 'unknown'. */
export function clientIp(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for');
  const first = forwarded?.split(',')[0]?.trim();
  if (first) return first;
  return request.headers.get('x-real-ip') ?? 'unknown';
}
