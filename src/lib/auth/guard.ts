/**
 * Session guard for API route handlers: resolves the authenticated user from
 * the request cookie, or null when unauthenticated. Callers return the
 * 401 envelope themselves (contracts/api.md).
 */
import { getEnv } from '../env.ts';
import { getSessionFromRequest } from './session.ts';

export interface AuthContext {
  userId: string;
  requestId: string;
}

/**
 * Resolve the authenticated user for a route handler. Returns null when the
 * session cookie is missing, tampered, or expired.
 */
export function authenticate(request: Request, requestId: string): AuthContext | null {
  const env = getEnv();
  const session = getSessionFromRequest(request, env.AUTH_SECRET);
  return session ? { userId: session.uid, requestId } : null;
}
