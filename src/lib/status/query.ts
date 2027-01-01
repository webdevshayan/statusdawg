/**
 * Public status page read path (M5): per-component status, 30d uptime,
 * recent history, open incidents. Builds both the HTML page data and the
 * JSON snapshot (contracts/api.md shape) from one query pass.
 */
import { and, desc, eq, gte, isNull } from 'drizzle-orm';
import type { Db } from '../db/client.ts';
import { checks, components, incidents, pages } from '../db/schema.ts';
import { computeUptime, UPTIME_WINDOW_MS } from './uptime.ts';

export type ComponentStatus = 'up' | 'down' | null;

export interface StatusComponent {
  name: string;
  status: ComponentStatus;
  lastCheckedAt: number | null;
  uptime30d: number | null;
  openIncidentSince: number | null;
  history: Array<{ checkedAt: number; statusCode: number | null; latencyMs: number | null }>;
}

export interface StatusIncident {
  componentName: string;
  startedAt: number;
  resolvedAt: number | null;
  summaryMd: string | null;
}

export interface StatusSnapshot {
  slug: string;
  pageName: string;
  overall: 'up' | 'down';
  components: StatusComponent[];
  incidents: StatusIncident[];
  generatedAt: number;
}

/** Load the page id/name by slug, or null when unknown (caller 404s). */
export async function findPageBySlug(db: Db, slug: string) {
  const rows = await db.select({ id: pages.id, name: pages.name, slug: pages.slug }).from(pages).where(eq(pages.slug, slug)).limit(1);
  return rows[0] ?? null;
}

/** ISO HH:MM helper used by the summary input builder. */
export function toIso(ms: number): string {
  return new Date(ms).toISOString();
}

/**
 * Build the full snapshot for a status page. `overall` = down when any
 * component has an open incident, else up (contracts/api.md).
 */
export async function buildStatusSnapshot(
  db: Db,
  slug: string,
  nowMs: number,
): Promise<StatusSnapshot | null> {
  const page = await findPageBySlug(db, slug);
  if (!page) return null;

  const comps = await db
    .select({
      id: components.id,
      name: components.name,
      lastStatus: components.lastStatus,
      lastCheckedAt: components.lastCheckedAt,
    })
    .from(components)
    .where(eq(components.pageId, page.id))
    .orderBy(components.createdAt);

  const since = nowMs - UPTIME_WINDOW_MS;
  const result: StatusComponent[] = [];
  for (const comp of comps) {
    result.push(await buildComponentStatus(db, comp, since, nowMs));
  }

  const incidentRows = await loadIncidents(db, page.id, since);
  const overall = result.some((c) => c.openIncidentSince !== null) ? 'down' : 'up';
  return {
    slug: page.slug,
    pageName: page.name,
    overall,
    components: result,
    incidents: incidentRows,
    generatedAt: nowMs,
  };
}

async function buildComponentStatus(
  db: Db,
  comp: { id: string; name: string; lastStatus: string | null; lastCheckedAt: number | null },
  since: number,
  nowMs: number,
): Promise<StatusComponent> {
  const windowRows = await db
    .select({ checkedAt: checks.checkedAt, statusCode: checks.statusCode })
    .from(checks)
    .where(and(eq(checks.componentId, comp.id), gte(checks.checkedAt, since)))
    .orderBy(desc(checks.checkedAt));

  const historyRows = await db
    .select({ checkedAt: checks.checkedAt, statusCode: checks.statusCode, latencyMs: checks.latencyMs })
    .from(checks)
    .where(eq(checks.componentId, comp.id))
    .orderBy(desc(checks.checkedAt))
    .limit(50);

  const openRows = await db
    .select({ startedAt: incidents.startedAt })
    .from(incidents)
    .where(and(eq(incidents.componentId, comp.id), isNull(incidents.resolvedAt)))
    .limit(1);

  const uptime = computeUptime(
    windowRows.map((r) => ({ checkedAt: r.checkedAt, statusCode: r.statusCode })),
    nowMs,
  );
  return {
    name: comp.name,
    status: (comp.lastStatus as ComponentStatus) ?? null,
    lastCheckedAt: comp.lastCheckedAt,
    uptime30d: uptime.uptimePct,
    openIncidentSince: openRows[0]?.startedAt ?? null,
    history: historyRows,
  };
}

/** Incidents across the page's components inside the 30d window (newest first). */
async function loadIncidents(db: Db, pageId: string, since: number): Promise<StatusIncident[]> {
  const compRows = await db
    .select({ id: components.id, name: components.name })
    .from(components)
    .where(eq(components.pageId, pageId));
  const out: StatusIncident[] = [];
  for (const comp of compRows) {
    const rows = await db
      .select({ startedAt: incidents.startedAt, resolvedAt: incidents.resolvedAt, summaryMd: incidents.summaryMd })
      .from(incidents)
      .where(and(eq(incidents.componentId, comp.id), gte(incidents.startedAt, since)))
      .orderBy(desc(incidents.startedAt))
      .limit(20);
    for (const row of rows) {
      out.push({ componentName: comp.name, startedAt: row.startedAt, resolvedAt: row.resolvedAt, summaryMd: row.summaryMd });
    }
  }
  return out.sort((a, b) => b.startedAt - a.startedAt).slice(0, 20);
}

/** Map the internal camelCase snapshot to the exact contracts/api.md wire shape. */
export function toApiShape(snapshot: StatusSnapshot) {
  return {
    slug: snapshot.slug,
    page_name: snapshot.pageName,
    overall: snapshot.overall,
    components: snapshot.components.map((c) => ({
      name: c.name,
      status: c.status,
      last_checked_at: c.lastCheckedAt,
      uptime_30d: c.uptime30d,
      open_incident_since: c.openIncidentSince,
    })),
    incidents: snapshot.incidents.map((i) => ({
      component: i.componentName,
      started_at: i.startedAt,
      resolved_at: i.resolvedAt,
      summary_md: i.summaryMd,
    })),
    generated_at: snapshot.generatedAt,
  };
}
