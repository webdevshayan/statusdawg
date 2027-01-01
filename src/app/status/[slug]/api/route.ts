/**
 * GET /status/{slug}/api — JSON snapshot per contracts/api.md shape
 * (snake_case keys, `overall` down when any component has an open
 * incident). Unknown slug -> 404 envelope. Cache: s-maxage=30,
 * stale-while-revalidate=60.
 */
import { getDb } from '@/lib/db/client';
import { apiError, newRequestId } from '@/lib/http/envelope';
import { buildStatusSnapshot, toApiShape } from '@/lib/status/query';

export const dynamic = 'force-dynamic';

interface Ctx {
  params: Promise<{ slug: string }>;
}

export async function GET(request: Request, ctx: Ctx): Promise<Response> {
  const requestId = newRequestId();
  const { slug } = await ctx.params;
  const snapshot = await buildStatusSnapshot(getDb(), slug, Date.now());
  if (!snapshot) {
    return apiError('not_found', 'Status page not found.', requestId);
  }
  return Response.json(toApiShape(snapshot), {
    headers: { 'cache-control': 's-maxage=30, stale-while-revalidate=60' },
  });
}
