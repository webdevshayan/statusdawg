/**
 * GET /api/cron/check — the tick orchestrator endpoint (contracts/api.md).
 * Bearer compared with timingSafeEqual against CRON_SECRET; mismatch/absent
 * -> 401 envelope. Runs one full tick and returns the tick counters.
 */
import { timingSafeEqual } from 'node:crypto';
import { getDb } from '@/lib/db/client';
import { getEnv } from '@/lib/env';
import { apiError, newRequestId } from '@/lib/http/envelope';
import { runTick } from '@/lib/tick/run';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/** Constant-time bearer comparison (security.md §5). */
export function bearerMatches(header: string | null, secret: string): boolean {
  if (!header) return false;
  const match = header.match(/^Bearer\s+(.+)$/i);
  const providedValue = match?.[1];
  if (!providedValue) return false;
  const provided = Buffer.from(providedValue);
  const expected = Buffer.from(secret);
  if (provided.length !== expected.length) return false;
  return timingSafeEqual(provided, expected);
}

export async function GET(request: Request): Promise<Response> {
  const requestId = newRequestId();
  const env = getEnv();
  if (!bearerMatches(request.headers.get('authorization'), env.CRON_SECRET)) {
    return apiError('unauthorized', 'Cron authentication failed.', requestId);
  }
  const result = await runTick(getDb(), Date.now());
  return Response.json(result);
}
