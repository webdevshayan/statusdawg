/**
 * Public status page read path (M5): per-component status, 30d uptime,
 * recent history, open incidents. Builds both the HTML page data and the
 * JSON snapshot (contracts/api.md shape) from one query pass.
 *
 * QA MED-N+1: per-component queries were batched — checks/incidents for ALL
 * components of a page now load in <= 3 statements total (window checks,
 * sparse-history top-up, incidents), independent of component count.
 */
import { and, desc, eq, gte, inArray, isNull, or } from 'drizzle-orm';
import type { Client } from '@libsql/client';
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

/** One check row as used for uptime + history (statusCode/latency nullable). */
interface CheckRow {
  checkedAt: number;
  statusCode: number | null;
  latencyMs: number | null;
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
  const compIds = comps.map((c) => c.id);

  // 1/3 — window checks for ALL components in one statement (30d uptime
  // input). Per-component ordering (desc checked_at) is preserved by the
  // global ORDER BY when grouping in memory.
  const windowByComp = new Map<string, CheckRow[]>();
  if (compIds.length > 0) {
    const windowRows = await db
      .select({
        componentId: checks.componentId,
        checkedAt: checks.checkedAt,
        statusCode: checks.statusCode,
        latencyMs: checks.latencyMs,
      })
      .from(checks)
      .where(and(inArray(checks.componentId, compIds), gte(checks.checkedAt, since)))
      .orderBy(desc(checks.checkedAt));
    for (const row of windowRows) {
      const list = windowByComp.get(row.componentId) ?? [];
      list.push({ checkedAt: row.checkedAt, statusCode: row.statusCode, latencyMs: row.latencyMs });
      windowByComp.set(row.componentId, list);
    }
  }

  // History = last 50 checks per component. For a component with >= 50
  // in-window checks, the last 50 ever ARE the last 50 in-window (out-of-
  // window checks are strictly older), so they derive from the window rows
  // in memory. Only sparse components (few/no recent checks) need a further
  // read — batched into ONE statement below. Snapshot shape is unchanged.
  const historyByComp = new Map<string, CheckRow[]>();
  for (const [compId, rows] of windowByComp) {
    if (rows.length >= 50) historyByComp.set(compId, rows.slice(0, 50));
  }
  const sparseIds = compIds.filter((id) => (windowByComp.get(id)?.length ?? 0) < 50);
  if (sparseIds.length > 0) {
    const sparseHistory = await loadHistoryForSparseComponents(db.$client, sparseIds);
    for (const [compId, rows] of sparseHistory) historyByComp.set(compId, rows);
  }

  // 3/3 — incidents for ALL components in one statement: open incidents
  // (any age, they set overall=down and open_incident_since) plus window
  // incidents for the public list. Join supplies the component name.
  const incidentRows =
    compIds.length === 0
      ? []
      : await db
          .select({
            componentId: incidents.componentId,
            componentName: components.name,
            startedAt: incidents.startedAt,
            resolvedAt: incidents.resolvedAt,
            summaryMd: incidents.summaryMd,
          })
          .from(incidents)
          .innerJoin(components, eq(incidents.componentId, components.id))
          .where(
            and(
              inArray(incidents.componentId, compIds),
              or(isNull(incidents.resolvedAt), gte(incidents.startedAt, since)),
            ),
          );

  // Open incidents feed the status badge; the incident machine guarantees at
  // most one open per component (partial unique index, ADR-002).
  const openByComp = new Map<string, number>();
  const incidentsInWindow: StatusIncident[] = [];
  for (const row of incidentRows) {
    if (row.resolvedAt === null) {
      const prev = openByComp.get(row.componentId);
      if (prev === undefined || row.startedAt < prev) openByComp.set(row.componentId, row.startedAt);
    }
    if (row.startedAt >= since) {
      incidentsInWindow.push({
        componentName: row.componentName,
        startedAt: row.startedAt,
        resolvedAt: row.resolvedAt,
        summaryMd: row.summaryMd,
      });
    }
  }
  incidentsInWindow.sort((a, b) => b.startedAt - a.startedAt);

  const result: StatusComponent[] = comps.map((comp) => ({
    name: comp.name,
    status: (comp.lastStatus as ComponentStatus) ?? null,
    lastCheckedAt: comp.lastCheckedAt,
    uptime30d: computeUptime(windowByComp.get(comp.id) ?? [], nowMs).uptimePct,
    openIncidentSince: openByComp.get(comp.id) ?? null,
    history: historyByComp.get(comp.id) ?? [],
  }));

  const overall = result.some((c) => c.openIncidentSince !== null) ? 'down' : 'up';
  return {
    slug: page.slug,
    pageName: page.name,
    overall,
    components: result,
    incidents: incidentsInWindow.slice(0, 20),
    generatedAt: nowMs,
  };
}

/**
 * Batched "last 50 checks" for components that lack 50 in-window rows.
 * ONE statement per up-to-400 components: a UNION ALL of per-component
 * `ORDER BY checked_at DESC LIMIT 50` subqueries, each index-backed
 * (checks_component_checked_idx) and stopping at 50 rows. SQLite caps
 * compound selects at 500 terms, so oversized batches are chunked.
 */
async function loadHistoryForSparseComponents(
  client: Client,
  componentIds: string[],
): Promise<Map<string, CheckRow[]>> {
  const out = new Map<string, CheckRow[]>();
  const CHUNK_SIZE = 400;
  for (let i = 0; i < componentIds.length; i += CHUNK_SIZE) {
    const chunk = componentIds.slice(i, i + CHUNK_SIZE);
    const branch =
      'SELECT component_id, checked_at, status_code, latency_ms FROM ' +
      '(SELECT component_id, checked_at, status_code, latency_ms FROM checks ' +
      'WHERE component_id = ? ORDER BY checked_at DESC LIMIT 50)';
    const res = await client.execute({ sql: chunk.map(() => branch).join(' UNION ALL '), args: chunk });
    for (const row of res.rows) {
      const compId = String(row.component_id);
      const list = out.get(compId) ?? [];
      list.push({
        checkedAt: Number(row.checked_at),
        statusCode: row.status_code === null ? null : Number(row.status_code),
        latencyMs: row.latency_ms === null ? null : Number(row.latency_ms),
      });
      out.set(compId, list);
    }
  }
  return out;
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
