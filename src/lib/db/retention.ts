/**
 * Retention policy implementation (contracts/data.md, merge-blocking):
 * - checks older than 90 days deleted (strictly older; 90d boundary kept);
 * - hard cap 100k rows per component, oldest beyond cap removed;
 * - alerts older than 180 days deleted (by created_at);
 * - unverified subscribers older than 30 days deleted (QA MED-unbounded:
 *   they can never receive alerts and their verify links expired after 24h);
 * - incidents are NOT pruned — deliberate slow-growth decision (one row per
 *   incident, minutes-to-days apart; historical records back the public
 *   status page), see contracts/data.md;
 * - every failure is logged and reported, never thrown into the tick.
 */
import type { Client } from '@libsql/client';

export const CHECKS_RETENTION_MS = 90 * 24 * 60 * 60 * 1000;
export const ALERTS_RETENTION_MS = 180 * 24 * 60 * 60 * 1000;
/** Unverified subscribers beyond this age are swept from the prune step. */
export const SUBSCRIBERS_UNVERIFIED_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
export const MAX_CHECKS_PER_COMPONENT = 100_000;

export interface PruneResult {
  prunedRows: number;
  error: string | null;
}

/** Count rows in `checks` for one component. */
async function countChecks(client: Client, componentId: string): Promise<number> {
  const res = await client.execute({
    sql: 'SELECT COUNT(*) AS n FROM checks WHERE component_id = ?',
    args: [componentId],
  });
  return Number(res.rows[0]?.n ?? 0);
}

/**
 * Enforce the 100k-per-component cap: delete the oldest rows beyond the cap.
 * Called from the prune step and after each check insert ("cap enforced on
 * insert"). Returns the number of rows deleted.
 */
export async function enforceCheckCap(
  client: Client,
  componentId: string,
): Promise<number> {
  const count = await countChecks(client, componentId);
  const excess = count - MAX_CHECKS_PER_COMPONENT;
  if (excess <= 0) return 0;
  const res = await client.execute({
    sql:
      'DELETE FROM checks WHERE id IN (' +
      'SELECT id FROM checks WHERE component_id = ? ' +
      'ORDER BY checked_at ASC, id ASC LIMIT ?)',
    args: [componentId, excess],
  });
  return Number(res.rowsAffected);
}

/**
 * Run one full retention prune. Best-effort by contract: any failure is
 * returned as `error` (and logged by the caller) instead of thrown.
 */
export async function runPrune(
  client: Client,
  nowMs: number = Date.now(),
): Promise<PruneResult> {
  try {
    let pruned = 0;
    const oldChecks = await client.execute({
      sql: 'DELETE FROM checks WHERE checked_at < ?',
      args: [nowMs - CHECKS_RETENTION_MS],
    });
    pruned += Number(oldChecks.rowsAffected);

    const components = await client.execute('SELECT id FROM components');
    for (const row of components.rows) {
      pruned += await enforceCheckCap(client, String(row.id));
    }

    const oldAlerts = await client.execute({
      sql: 'DELETE FROM alerts WHERE created_at < ?',
      args: [nowMs - ALERTS_RETENTION_MS],
    });
    pruned += Number(oldAlerts.rowsAffected);

    // Dead unverified subscribers: verified_at IS NULL and never will be
    // (their single-use verify link expired after 24h). Verified
    // subscribers are kept — explicit consent, real data (QA MED-unbounded).
    const staleSubscribers = await client.execute({
      sql: 'DELETE FROM subscribers WHERE verified_at IS NULL AND created_at < ?',
      args: [nowMs - SUBSCRIBERS_UNVERIFIED_RETENTION_MS],
    });
    pruned += Number(staleSubscribers.rowsAffected);
    return { prunedRows: pruned, error: null };
  } catch (err) {
    // Prune failure is logged and does not fail the check tick (data.md).
    const message = err instanceof Error ? err.message : String(err);
    console.error(JSON.stringify({ level: 'error', msg: 'retention prune failed', error: message }));
    return { prunedRows: 0, error: message };
  }
}
