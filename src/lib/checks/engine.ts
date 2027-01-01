/**
 * Per-component check execution (plan.md M2): run the SSRF-guarded fetcher,
 * append a `checks` row (status_code null on failure classes that never got
 * an HTTP response), update last_status/last_checked_at, and honor the 45s
 * idempotency interval (ADR-005) plus the 100k-row cap on insert.
 */
import { desc, eq } from 'drizzle-orm';
import type { Db } from '../db/client.ts';
import { components, checks } from '../db/schema.ts';
import { enforceCheckCap } from '../db/retention.ts';
import { newId } from '../ids.ts';
import { runGuardedCheck, type CheckTransport, type CheckOutcome } from '../ssrf/fetcher.ts';
import type { DnsResolver } from '../ssrf/resolver.ts';

/** Minimum interval between checks of one component (ADR-005). */
export const CHECK_MIN_INTERVAL_MS = 45_000;

export interface CheckableComponent {
  id: string;
  name: string;
  checkUrl: string;
  lastCheckedAt: number | null;
}

export interface RecordedCheck {
  componentId: string;
  outcome: CheckOutcome;
  checkedAt: number;
}

/** Was the component checked within the 45s minimum interval? */
export function isWithinInterval(lastCheckedAt: number | null, nowMs: number): boolean {
  return lastCheckedAt !== null && nowMs - lastCheckedAt < CHECK_MIN_INTERVAL_MS;
}

/** All components (id, name, check_url, last_checked_at). */
export async function listComponents(db: Db): Promise<CheckableComponent[]> {
  return db
    .select({
      id: components.id,
      name: components.name,
      checkUrl: components.checkUrl,
      lastCheckedAt: components.lastCheckedAt,
    })
    .from(components);
}

/**
 * Components that are due for a check (outside the 45s idempotency window).
 * Two ticks inside 45s therefore insert no duplicate checks (ADR-005).
 */
export async function selectDueComponents(db: Db, nowMs: number): Promise<CheckableComponent[]> {
  const all = await listComponents(db);
  return all.filter((c) => !isWithinInterval(c.lastCheckedAt, nowMs));
}

/** Persist one check outcome: append row, update component, enforce cap. */
export async function recordCheck(
  db: Db,
  componentId: string,
  outcome: CheckOutcome,
  nowMs: number,
): Promise<void> {
  await db.insert(checks).values({
    id: newId(nowMs),
    componentId,
    statusCode: outcome.statusCode,
    latencyMs: outcome.latencyMs,
    checkedAt: nowMs,
  });
  await db
    .update(components)
    .set({ lastStatus: outcome.ok ? 'up' : 'down', lastCheckedAt: nowMs })
    .where(eq(components.id, componentId));
  // 100k/component cap enforced on insert (orchestrator decision, data.md).
  await enforceCheckCap(db.$client, componentId);
}

export interface CheckDeps {
  transport?: CheckTransport;
  /** Injectable DNS resolver (tests simulate public/private records). */
  resolve?: DnsResolver;
}

/** Run + record one check for a component at time nowMs. */
export async function checkComponent(
  db: Db,
  component: CheckableComponent,
  nowMs: number,
  deps: CheckDeps = {},
): Promise<RecordedCheck> {
  const outcome = await runGuardedCheck(component.checkUrl, { transport: deps.transport, resolve: deps.resolve });
  await recordCheck(db, component.id, outcome, nowMs);
  return { componentId: component.id, outcome, checkedAt: nowMs };
}

/** Latest check rows for a component, newest first (bounded). */
export async function latestChecks(db: Db, componentId: string, limit: number) {
  return db
    .select({ statusCode: checks.statusCode, latencyMs: checks.latencyMs, checkedAt: checks.checkedAt })
    .from(checks)
    .where(eq(checks.componentId, componentId))
    .orderBy(desc(checks.checkedAt))
    .limit(limit);
}
