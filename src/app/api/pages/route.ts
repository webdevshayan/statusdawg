/**
 * /api/pages — GET (list own pages) and POST (create {name, slug}).
 * Session required; 60/min per user (contracts/api.md).
 */
import { desc, eq } from 'drizzle-orm';
import { getDb } from '@/lib/db/client';
import { pages } from '@/lib/db/schema';
import { apiError, newRequestId, readJsonBody } from '@/lib/http/envelope';
import { consumeToken, LIMITS } from '@/lib/http/ratelimit';
import { authenticate } from '@/lib/auth/guard';
import { newId } from '@/lib/ids';
import { trimmedName, validateName, validateSlug } from '@/lib/validation/pages';

export const dynamic = 'force-dynamic';

export async function GET(request: Request): Promise<Response> {
  const requestId = newRequestId();
  const auth = authenticate(request, requestId);
  if (!auth) return apiError('unauthorized', 'Authentication required.', requestId);
  const limited = rateLimitCrud(auth.userId, requestId);
  if (limited) return limited;

  const db = getDb();
  const rows = await db
    .select({ id: pages.id, name: pages.name, slug: pages.slug, createdAt: pages.createdAt })
    .from(pages)
    .where(eq(pages.userId, auth.userId))
    .orderBy(desc(pages.createdAt));
  return Response.json({ pages: rows });
}

export async function POST(request: Request): Promise<Response> {
  const requestId = newRequestId();
  const auth = authenticate(request, requestId);
  if (!auth) return apiError('unauthorized', 'Authentication required.', requestId);
  const limited = rateLimitCrud(auth.userId, requestId);
  if (limited) return limited;

  const body = await readJsonBody(request);
  const name = typeof body?.name === 'string' ? body.name : '';
  const slug = typeof body?.slug === 'string' ? body.slug.trim().toLowerCase() : '';
  const nameCheck = validateName(name);
  if (!nameCheck.ok) return apiError('validation_error', nameCheck.message, requestId);
  const slugCheck = validateSlug(slug);
  if (!slugCheck.ok) return apiError('validation_error', slugCheck.message, requestId);

  const db = getDb();
  const slugTaken = await db.select({ id: pages.id }).from(pages).where(eq(pages.slug, slug)).limit(1);
  if (slugTaken.length > 0) return apiError('conflict', 'That slug is already taken.', requestId);

  const id = newId();
  try {
    await db.insert(pages).values({ id, userId: auth.userId, name: trimmedName(name), slug, createdAt: Date.now() });
  } catch (err) {
    const code = (err as { code?: string })?.code ?? '';
    if (code.startsWith('SQLITE_CONSTRAINT')) {
      return apiError('conflict', 'That slug is already taken.', requestId);
    }
    throw err;
  }
  return Response.json({ id, name: trimmedName(name), slug }, { status: 201 });
}

function rateLimitCrud(userId: string, requestId: string): Response | null {
  const limit = consumeToken(`crud:${userId}`, LIMITS.crud);
  if (!limit.allowed) {
    return apiError('rate_limited', 'Too many requests. Please slow down.', requestId);
  }
  return null;
}
