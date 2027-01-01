/**
 * GET /health — minimal liveness probe (no auth, no DB access). The full
 * contract endpoint is /api/health (DB ping).
 */
export const dynamic = 'force-dynamic';

export async function GET(): Promise<Response> {
  return Response.json({ status: 'ok' });
}
