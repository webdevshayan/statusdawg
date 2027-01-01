/**
 * POST /api/auth/logout — clears the session cookie (contracts/api.md).
 */
import { clearSessionCookie } from '@/lib/auth/session';

export const dynamic = 'force-dynamic';

export async function POST(): Promise<Response> {
  return Response.json(
    { status: 'ok' },
    { status: 200, headers: { 'set-cookie': clearSessionCookie() } },
  );
}
