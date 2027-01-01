/**
 * /api/pages/{id} — GET, PATCH, DELETE. Owner-scoped; foreign or missing
 * pages return 404 (no existence leak). DELETE cascades via FK.
 */
import { eq } from 'drizzle-orm';
import { getDb } from '@/lib/db/client';
import { components, pages } from '@/lib/db/schema';
import { apiError, newRequestId, readJsonBody } from '@/lib/http/envelope';
import { consumeToken, LIMITS } from '@/lib/http/ratelimit';
import { authenticate } from '@/lib/auth/guard';
import { loadOwnedPage } from '@/lib/validation/ownership';
import { trimmedName, validateName, validateSlug } from '@/lib/validation/pages';

export const dynamic = 'force-dynamic';

interface Ctx {
  params: Promise<{ id: string }>;
}

export async function GET(request: Request, ctx: Ctx): Promise<Response> {
  const requestId = newRequestId();
  const auth = authenticate(request, requestId);
  if (!auth) return apiError('unauthorized', 'Authentication required.', requestId);
  const { id } = await ctx.params;
  const page = await loadOwnedPage(id, auth.userId);
  if (!page) return apiError('not_found', 'Page not found.', requestId);
  const db = getDb();
  const comps = await db
    .select({ id: components.id, name: components.name, checkUrl: components.checkUrl, lastStatus: components.lastStatus, lastCheckedAt: components.lastCheckedAt })
    .from(components)
    .where(eq(components.pageId, page.id));
  return Response.json({ page: { id: page.id, name: page.name, slug: page.slug, createdAt: page.createdAt }, components: comps });
}

export async function PATCH(request: Request, ctx: Ctx): Promise<Response> {
  const requestId = newRequestId();
  const auth = authenticate(request, requestId);
  if (!auth) return apiError('unauthorized', 'Authentication required.', requestId);
  const limit = consumeToken(`crud:${auth.userId}`, LIMITS.crud);
  if (!limit.allowed) return apiError('rate_limited', 'Too many requests. Please slow down.', requestId);
  const { id } = await ctx.params;
  const page = await loadOwnedPage(id, auth.userId);
  if (!page) return apiError('not_found', 'Page not found.', requestId);

  const body = await readJsonBody(request);
  const updates: { name?: string; slug?: string } = {};
  if (typeof body?.name === 'string') {
    const check = validateName(body.name);
    if (!check.ok) return apiError('validation_error', check.message, requestId);
    updates.name = trimmedName(body.name);
  }
  if (typeof body?.slug === 'string') {
    const slug = body.slug.trim().toLowerCase();
    const check = validateSlug(slug);
    if (!check.ok) return apiError('validation_error', check.message, requestId);
    const taken = await getDb().select({ id: pages.id }).from(pages).where(eq(pages.slug, slug)).limit(1);
    if (taken[0] && taken[0].id !== page.id) return apiError('conflict', 'That slug is already taken.', requestId);
    updates.slug = slug;
  }
  if (Object.keys(updates).length === 0) {
    return apiError('validation_error', 'Nothing to update. Provide name and/or slug.', requestId);
  }
  await getDb().update(pages).set(updates).where(eq(pages.id, page.id));
  return Response.json({ id: page.id, ...updates });
}

export async function DELETE(request: Request, ctx: Ctx): Promise<Response> {
  const requestId = newRequestId();
  const auth = authenticate(request, requestId);
  if (!auth) return apiError('unauthorized', 'Authentication required.', requestId);
  const { id } = await ctx.params;
  const page = await loadOwnedPage(id, auth.userId);
  if (!page) return apiError('not_found', 'Page not found.', requestId);
  await getDb().delete(pages).where(eq(pages.id, page.id)); // FK cascade
  return Response.json({ status: 'ok' });
}
