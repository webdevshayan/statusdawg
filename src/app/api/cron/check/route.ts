/**
 * GET /api/cron/check — the tick orchestrator endpoint (contracts/api.md).
 * Bearer compared with timingSafeEqual against CRON_SECRET; mismatch/absent
 * -> 401 envelope. Runs one full tick and returns the tick counters.
 */
import { getDb } from '@/lib/db/client';
import { getEnv } from '@/lib/env';
import { apiError, newRequestId } from '@/lib/http/envelope';
import { bearerMatches } from '@/lib/auth/cron';
import { runTick } from '@/lib/tick/run';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(request: Request): Promise<Response> {
  const requestId = newRequestId();
  const env = getEnv();
  if (!bearerMatches(request.headers.get('authorization'), env.CRON_SECRET)) {
    return apiError('unauthorized', 'Cron authentication failed.', requestId);
  }
  const result = await runTick(getDb(), Date.now());
  return Response.json(result);
}
