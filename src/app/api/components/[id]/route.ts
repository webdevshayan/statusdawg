/**
 * /api/components/{id} — PATCH {name?, check_url?}, DELETE. Owner-scoped
 * via the pages join; foreign ids -> 404 (no existence leak).
 */
import { eq } from 'drizzle-orm';
import { getDb } from '@/lib/db/client';
import { components } from '@/lib/db/schema';
import { apiError, newRequestId, readJsonBody } from '@/lib/http/envelope';
import { consumeToken, LIMITS } from '@/lib/http/ratelimit';
import { authenticate } from '@/lib/auth/guard';
import { loadOwnedComponent } from '@/lib/validation/ownership';
import { trimmedName, validateName } from '@/lib/validation/pages';
import { assertCheckUrlWritable } from '@/lib/ssrf/validate';
import { InvalidCheckUrlError } from '@/lib/ssrf/url';

export const dynamic = 'force-dynamic';

interface Ctx {
  params: Promise<{ id: string }>;
}

export async function PATCH(request: Request, ctx: Ctx): Promise<Response> {
  const requestId = newRequestId();
  const auth = authenticate(request, requestId);
  if (!auth) return apiError('unauthorized', 'Authentication required.', requestId);
  const limit = consumeToken(`crud:${auth.userId}`, LIMITS.crud);
  if (!limit.allowed) return apiError('rate_limited', 'Too many requests. Please slow down.', requestId);
  const { id } = await ctx.params;
  const component = await loadOwnedComponent(id, auth.userId);
  if (!component) return apiError('not_found', 'Component not found.', requestId);

  const body = await readJsonBody(request);
  const updates: { name?: string; checkUrl?: string } = {};
  if (typeof body?.name === 'string') {
    const check = validateName(body.name);
    if (!check.ok) return apiError('validation_error', check.message, requestId);
    updates.name = trimmedName(body.name);
  }
  if (typeof body?.check_url === 'string') {
    const raw = body.check_url.trim();
    try {
      await assertCheckUrlWritable(raw);
    } catch (err) {
      if (err instanceof InvalidCheckUrlError) {
        return apiError('validation_error', `invalid_check_url: ${err.message}`, requestId);
      }
      throw err;
    }
    updates.checkUrl = raw;
  }
  if (Object.keys(updates).length === 0) {
    return apiError('validation_error', 'Nothing to update. Provide name and/or check_url.', requestId);
  }
  await getDb().update(components).set(updates).where(eq(components.id, component.id));
  return Response.json({ id: component.id, ...updates });
}

export async function DELETE(request: Request, ctx: Ctx): Promise<Response> {
  const requestId = newRequestId();
  const auth = authenticate(request, requestId);
  if (!auth) return apiError('unauthorized', 'Authentication required.', requestId);
  const { id } = await ctx.params;
  const component = await loadOwnedComponent(id, auth.userId);
  if (!component) return apiError('not_found', 'Component not found.', requestId);
  await getDb().delete(components).where(eq(components.id, component.id)); // FK cascade
  return Response.json({ status: 'ok' });
}
