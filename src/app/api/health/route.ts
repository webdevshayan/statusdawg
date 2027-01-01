/**
 * GET /api/health — liveness + DB ping (plan.md M0). No auth, no DB write.
 * 200 {status:"ok", db:"ok"}; 503 {status:"down", db:"down"} when the DB is
 * unreachable.
 */
import { sql } from 'drizzle-orm';
import { getDb } from '@/lib/db/client';

export const dynamic = 'force-dynamic';

export async function GET(): Promise<Response> {
  try {
    await getDb().run(sql`SELECT 1`);
    return Response.json({ status: 'ok', db: 'ok' });
  } catch {
    return Response.json({ status: 'down', db: 'down' }, { status: 503 });
  }
}
