/**
 * POST /api/auth/register — {email, password} (>=8 chars); creates the user
 * and starts a session (contracts/api.md). 5/hour per IP.
 */
import { eq } from 'drizzle-orm';
import { getDb } from '@/lib/db/client';
import { users } from '@/lib/db/schema';
import { getEnv } from '@/lib/env';
import { newId } from '@/lib/ids';
import { apiError, clientIp, newRequestId, readJsonBody } from '@/lib/http/envelope';
import { consumeToken, LIMITS } from '@/lib/http/ratelimit';
import { hashPassword, isPasswordValid, normalizeEmail } from '@/lib/auth/password';
import { sessionSetCookie } from '@/lib/auth/session';

export const dynamic = 'force-dynamic';

export async function POST(request: Request): Promise<Response> {
  const requestId = newRequestId();
  const limit = consumeToken(`register:${clientIp(request)}`, LIMITS.register);
  if (!limit.allowed) {
    return apiError('rate_limited', 'Too many registration attempts. Please try again later.', requestId);
  }

  const body = await readJsonBody(request);
  const email = typeof body?.email === 'string' ? body.email : '';
  const password = typeof body?.password === 'string' ? body.password : '';
  const normalized = normalizeEmail(email);
  if (!normalized || !isPasswordValid(password)) {
    return apiError('validation_error', 'Provide a valid email and a password of at least 8 characters.', requestId);
  }

  const db = getDb();
  const existing = await db.select({ id: users.id }).from(users).where(eq(users.email, normalized)).limit(1);
  if (existing.length > 0) {
    return apiError('conflict', 'That email cannot be registered.', requestId);
  }

  const id = newId();
  const passwordHash = await hashPassword(password);
  try {
    await db.insert(users).values({ id, email: normalized, passwordHash, createdAt: Date.now() });
  } catch (err) {
    // Concurrent duplicate: the unique index is the source of truth.
    const code = (err as { code?: string })?.code ?? '';
    if (code.startsWith('SQLITE_CONSTRAINT')) {
      return apiError('conflict', 'That email cannot be registered.', requestId);
    }
    throw err;
  }
  return Response.json(
    { id, email: normalized },
    {
      status: 201,
      headers: { 'set-cookie': sessionSetCookie(id, getEnv().AUTH_SECRET) },
    },
  );
}
