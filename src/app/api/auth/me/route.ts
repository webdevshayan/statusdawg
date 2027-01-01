/**
 * GET /api/auth/me — `{id, email}` for the session user, or 401 envelope.
 */
import { eq } from 'drizzle-orm';
import { getDb } from '@/lib/db/client';
import { users } from '@/lib/db/schema';
import { getEnv } from '@/lib/env';
import { apiError, newRequestId } from '@/lib/http/envelope';
import { authenticate } from '@/lib/auth/guard';

export const dynamic = 'force-dynamic';

export async function GET(request: Request): Promise<Response> {
  const requestId = newRequestId();
  const auth = authenticate(request, requestId);
  if (!auth) return apiError('unauthorized', 'Authentication required.', requestId);

  const db = getDb();
  const rows = await db.select({ id: users.id, email: users.email }).from(users).where(eq(users.id, auth.userId)).limit(1);
  const user = rows[0];
  if (!user) return apiError('unauthorized', 'Authentication required.', requestId);
  return Response.json({ id: user.id, email: user.email });
}
