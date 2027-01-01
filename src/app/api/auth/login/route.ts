/**
 * POST /api/auth/login — session cookie rotated on login; generic
 * `unauthorized` on bad credentials (no user enumeration). Rate limit
 * 10/min/IP (orchestrator decision 1).
 */
import { eq } from 'drizzle-orm';
import { getDb } from '@/lib/db/client';
import { users } from '@/lib/db/schema';
import { getEnv } from '@/lib/env';
import { apiError, clientIp, newRequestId, readJsonBody } from '@/lib/http/envelope';
import { consumeToken, LIMITS } from '@/lib/http/ratelimit';
import { normalizeEmail, verifyPassword } from '@/lib/auth/password';
import { sessionSetCookie } from '@/lib/auth/session';

export const dynamic = 'force-dynamic';

const GENERIC_LOGIN_ERROR = 'Invalid email or password.';

export async function POST(request: Request): Promise<Response> {
  const requestId = newRequestId();
  const limit = consumeToken(`login:${clientIp(request)}`, LIMITS.login);
  if (!limit.allowed) {
    return apiError('rate_limited', 'Too many login attempts. Please try again later.', requestId);
  }

  const body = await readJsonBody(request);
  const email = typeof body?.email === 'string' ? body.email : '';
  const password = typeof body?.password === 'string' ? body.password : '';
  const normalized = normalizeEmail(email);
  if (!normalized || password.length === 0) {
    return apiError('unauthorized', GENERIC_LOGIN_ERROR, requestId);
  }

  const db = getDb();
  const rows = await db
    .select({ id: users.id, passwordHash: users.passwordHash })
    .from(users)
    .where(eq(users.email, normalized))
    .limit(1);
  const user = rows[0];
  if (!user || !(await verifyPassword(password, user.passwordHash))) {
    return apiError('unauthorized', GENERIC_LOGIN_ERROR, requestId);
  }
  // Fresh token on every login (rotation per orchestrator decision 1).
  return Response.json(
    { id: user.id, email: normalized },
    { status: 200, headers: { 'set-cookie': sessionSetCookie(user.id, getEnv().AUTH_SECRET) } },
  );
}
