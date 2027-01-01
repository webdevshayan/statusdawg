/**
 * /api/pages/{id}/components — GET, POST {name, check_url}. check_url is
 * SSRF-validated at write time; failures -> 422 `invalid_check_url`.
 */
import { eq } from 'drizzle-orm';
import { getDb } from '@/lib/db/client';
import { components } from '@/lib/db/schema';
import { apiError, newRequestId, readJsonBody } from '@/lib/http/envelope';
import { consumeToken, LIMITS } from '@/lib/http/ratelimit';
import { authenticate } from '@/lib/auth/guard';
import { newId } from '@/lib/ids';
import { loadOwnedPage } from '@/lib/validation/ownership';
import { trimmedName, validateName } from '@/lib/validation/pages';
import { assertCheckUrlWritable } from '@/lib/ssrf/validate';
import { InvalidCheckUrlError } from '@/lib/ssrf/url';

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
  const rows = await db
    .select({ id: components.id, name: components.name, checkUrl: components.checkUrl, lastStatus: components.lastStatus, lastCheckedAt: components.lastCheckedAt })
    .from(components)
    .where(eq(components.pageId, page.id));
  return Response.json({ components: rows });
}

export async function POST(request: Request, ctx: Ctx): Promise<Response> {
  const requestId = newRequestId();
  const auth = authenticate(request, requestId);
  if (!auth) return apiError('unauthorized', 'Authentication required.', requestId);
  const limit = consumeToken(`crud:${auth.userId}`, LIMITS.crud);
  if (!limit.allowed) return apiError('rate_limited', 'Too many requests. Please slow down.', requestId);
  const { id } = await ctx.params;
  const page = await loadOwnedPage(id, auth.userId);
  if (!page) return apiError('not_found', 'Page not found.', requestId);

  const body = await readJsonBody(request);
  const name = typeof body?.name === 'string' ? body.name : '';
  const checkUrl = typeof body?.check_url === 'string' ? body.check_url.trim() : '';
  const nameCheck = validateName(name);
  if (!nameCheck.ok) return apiError('validation_error', nameCheck.message, requestId);
  if (!checkUrl) return apiError('validation_error', 'check_url is required.', requestId);

  let url: URL;
  try {
    url = await assertCheckUrlWritable(checkUrl);
  } catch (err) {
    if (err instanceof InvalidCheckUrlError) {
      return apiError('validation_error', `invalid_check_url: ${err.message}`, requestId);
    }
    throw err;
  }

  const db = getDb();
  const componentId = newId();
  await db.insert(components).values({
    id: componentId,
    pageId: page.id,
    name: trimmedName(name),
    checkUrl: url.toString(),
    lastStatus: null,
    lastCheckedAt: null,
    createdAt: Date.now(),
  });
  return Response.json({ id: componentId, name: trimmedName(name), checkUrl: url.toString() }, { status: 201 });
}
