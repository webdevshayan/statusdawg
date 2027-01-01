/**
 * Incident persistence layer: applies the state machine (ADR-002) to the DB
 * after each new check row. Single open incident per component is enforced
 * by the partial unique index; a second open attempt is a no-op.
 */
import { and, desc, eq, isNull } from 'drizzle-orm';
import type { Db } from '../db/client.ts';
import { checks, incidents } from '../db/schema.ts';
import { newId } from '../ids.ts';
import { evaluateMachine, isFailedCheck } from './machine.ts';

/** Look-back window when deriving consecutive runs from the checks table. */
const LOOKBACK_ROWS = 500;

/** Open the incident; no-op when one is already open (storage constraint). */
export async function openIncident(
  db: Db,
  componentId: string,
  startedAt: number,
): Promise<string | null> {
  // No conflict target: matches the partial unique index (any violation is
  // a no-op), so a second open attempt cannot create a second incident.
  const rows = await db
    .insert(incidents)
    .values({ id: newId(), componentId, startedAt, resolvedAt: null, summaryMd: null, createdAt: Date.now() })
    .onConflictDoNothing()
    .returning({ id: incidents.id });
  return rows[0]?.id ?? null;
}

/** Resolve the open incident for a component. Returns the id or null. */
export async function resolveOpenIncident(
  db: Db,
  componentId: string,
  resolvedAt: number,
): Promise<string | null> {
  const rows = await db
    .update(incidents)
    .set({ resolvedAt })
    .where(and(eq(incidents.componentId, componentId), isNull(incidents.resolvedAt)))
    .returning({ id: incidents.id });
  return rows[0]?.id ?? null;
}

/** Fetch the open incident id for a component, if any. */
export async function getOpenIncidentId(db: Db, componentId: string): Promise<string | null> {
  const rows = await db
    .select({ id: incidents.id })
    .from(incidents)
    .where(and(eq(incidents.componentId, componentId), isNull(incidents.resolvedAt)))
    .limit(1);
  return rows[0]?.id ?? null;
}

/** Load recent checks for the machine, newest first. */
async function recentChecks(db: Db, componentId: string) {
  return db
    .select({ checkedAt: checks.checkedAt, statusCode: checks.statusCode })
    .from(checks)
    .where(eq(checks.componentId, componentId))
    .orderBy(desc(checks.checkedAt), desc(checks.id))
    .limit(LOOKBACK_ROWS);
}

export interface IncidentTransitionResult {
  openedIncidentId: string | null;
  resolvedIncidentId: string | null;
}

/**
 * Feed the state machine for `componentId` after a check was recorded.
 * Derives consecutive runs from the checks table (stateless, ADR-002).
 */
export async function applyIncidentMachine(
  db: Db,
  componentId: string,
): Promise<IncidentTransitionResult> {
  const rows = await recentChecks(db, componentId);
  const machineRows = rows.map((r) => ({ checkedAt: r.checkedAt, failed: isFailedCheck(r.statusCode) }));
  const hasOpen = (await getOpenIncidentId(db, componentId)) !== null;
  const transition = evaluateMachine(machineRows, hasOpen);

  if (transition.kind === 'open') {
    const id = await openIncident(db, componentId, transition.startedAt);
    return { openedIncidentId: id, resolvedIncidentId: null };
  }
  if (transition.kind === 'resolve') {
    const id = await resolveOpenIncident(db, componentId, transition.resolvedAt);
    return { openedIncidentId: null, resolvedIncidentId: id };
  }
  return { openedIncidentId: null, resolvedIncidentId: null };
}

/** Guard against accidental double-open: true when an open incident exists. */
export async function hasOpenIncident(db: Db, componentId: string): Promise<boolean> {
  const rows = await db
    .select({ id: incidents.id })
    .from(incidents)
    .where(and(eq(incidents.componentId, componentId), isNull(incidents.resolvedAt)))
    .limit(1);
  return rows.length > 0;
}
