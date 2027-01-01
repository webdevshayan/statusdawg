/**
 * POST /status/{slug}/subscribe — {email}; 5/hour per IP+slug; ALWAYS
 * {status:"ok"} regardless of new/duplicate/unknown slug (no enumeration,
 * contracts/api.md). Unknown slug or malformed page state creates nothing.
 */
import { getDb } from '@/lib/db/client';
import { apiError, clientIp, newRequestId, readJsonBody } from '@/lib/http/envelope';
import { consumeToken, LIMITS } from '@/lib/http/ratelimit';
import { createOrUpdateSubscriber } from '@/lib/subscribe/service';
import { normalizeEmail } from '@/lib/auth/password';

export const dynamic = 'force-dynamic';

interface Ctx {
  params: Promise<{ slug: string }>;
}

export async function POST(request: Request, ctx: Ctx): Promise<Response> {
  const requestId = newRequestId();
  const { slug } = await ctx.params;
  const limit = consumeToken(`subscribe:${clientIp(request)}:${slug}`, LIMITS.subscribe);
  if (!limit.allowed) {
    return apiError('rate_limited', 'Too many subscription attempts. Please try again later.', requestId);
  }

  const body = await readJsonBody(request);
  const email = typeof body?.email === 'string' ? body.email : '';
  const normalized = normalizeEmail(email);
  if (!normalized) {
    return apiError('validation_error', 'Provide a valid email address.', requestId);
  }

  // No enumeration: identical response whether the slug exists or not.
  await createOrUpdateSubscriber(getDb(), slug, normalized, Date.now());
  return Response.json({ status: 'ok' });
}
