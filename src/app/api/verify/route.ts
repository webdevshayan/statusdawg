/**
 * GET /api/verify?token= — subscriber email verification (security.md §3):
 * 20/h per IP; 32-byte hex token, 24h expiry (injectable clock), single use
 * (nulled on success), constant-time compare. Invalid/expired get a neutral
 * page that does not distinguish the two cases.
 */
import { getDb } from '@/lib/db/client';
import { apiError, clientIp, newRequestId } from '@/lib/http/envelope';
import { consumeToken, LIMITS } from '@/lib/http/ratelimit';
import { verifySubscriberToken } from '@/lib/subscribe/service';

export const dynamic = 'force-dynamic';

export async function GET(request: Request): Promise<Response> {
  const requestId = newRequestId();
  const limit = consumeToken(`verify:${clientIp(request)}`, LIMITS.verify);
  if (!limit.allowed) {
    return apiError('rate_limited', 'Too many verification attempts. Please try again later.', requestId);
  }

  const url = new URL(request.url);
  const token = url.searchParams.get('token') ?? '';
  if (!token) return neutralPage();

  const outcome = await verifySubscriberToken(getDb(), token, Date.now());
  if (!outcome.ok) return neutralPage();
  return successPage();
}

/** Identical neutral response for invalid/expired/missing tokens. */
function neutralPage(): Response {
  return pageResponse(
    '<!doctype html><html><head><title>StatusDawg</title></head><body>' +
      '<h1>Subscription link</h1><p>This link is invalid, has expired, or was already used.</p>' +
      '<p>If you still want status updates, subscribe again on the status page.</p></body></html>',
  );
}

function successPage(): Response {
  return pageResponse(
    '<!doctype html><html><head><title>StatusDawg</title></head><body>' +
      '<h1>Email verified</h1><p>You will now receive incident alerts for this status page.</p></body></html>',
  );
}

function pageResponse(html: string): Response {
  return new Response(html, {
    status: 200,
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
  });
}
