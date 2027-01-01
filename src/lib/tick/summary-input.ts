/**
 * Summary input assembly (M4/ADR-003): builds the structured JSON ONLY from
 * `checks` rows in the incident window (timestamps, status codes, latencies)
 * plus names — never page HTML, never arbitrary user text. Also owns the
 * write-once summary_md invariant (re-running with summary_md set is a
 * no-op).
 */
import { and, desc, eq, gte } from 'drizzle-orm';
import type { Db } from '../db/client.ts';
import { checks, components, incidents, pages } from '../db/schema.ts';
import { generateSummary } from '../llm/summary.ts';
import type { LlmClient } from '../llm/client.ts';
import type { SummaryInput } from '../llm/guard.ts';
import { toIso } from '../status/query.ts';

function hhmm(iso: string): string {
  return iso.slice(11, 16);
}

/**
 * Build the structured summary input for an open incident from the checks
 * table. Returns null when the incident/component/page row is missing.
 */
export async function buildSummaryInput(
  db: Db,
  incidentId: string,
  nowMs: number,
): Promise<SummaryInput | null> {
  const meta = await db
    .select({
      componentName: components.name,
      pageName: pages.name,
      componentId: components.id,
      startedAt: incidents.startedAt,
    })
    .from(incidents)
    .innerJoin(components, eq(components.id, incidents.componentId))
    .innerJoin(pages, eq(pages.id, components.pageId))
    .where(eq(incidents.id, incidentId))
    .limit(1);
  const row = meta[0];
  if (!row) return null;

  const checkRows = await db
    .select({ checkedAt: checks.checkedAt, statusCode: checks.statusCode, latencyMs: checks.latencyMs })
    .from(checks)
    .where(and(eq(checks.componentId, row.componentId), gte(checks.checkedAt, row.startedAt)))
    .orderBy(desc(checks.checkedAt));
  const ordered = [...checkRows].reverse(); // oldest -> newest for the window

  const failed = ordered.filter((c) => c.statusCode === null || c.statusCode < 200 || c.statusCode >= 300);
  const observed = [...new Set(ordered.map((c) => c.statusCode).filter((c): c is number => c !== null))];

  return {
    pageName: row.pageName,
    componentName: row.componentName,
    incidentStartedAt: row.startedAt,
    incidentStartedAtIso: toIso(row.startedAt),
    windowEndAtIso: toIso(nowMs),
    totalChecks: ordered.length,
    failedChecks: failed.length,
    okChecks: ordered.length - failed.length,
    statusCodesObserved: observed,
    lastStatusCode: ordered.at(-1)?.statusCode ?? null,
    checks: ordered.map((c) => {
      const iso = toIso(c.checkedAt);
      return {
        checkedAt: c.checkedAt,
        checkedAtIso: iso,
        checkedAtHHMM: hhmm(iso),
        statusCode: c.statusCode,
        latencyMs: c.latencyMs,
      };
    }),
  };
}

/**
 * Write the summary once per incident (M4 gate): if summary_md is already
 * set, re-running is a no-op. LLM failure/absence degrades to the template.
 */
export async function writeSummaryOnce(
  db: Db,
  incidentId: string,
  input: SummaryInput,
  llm: LlmClient | null,
): Promise<void> {
  const existing = await db
    .select({ summaryMd: incidents.summaryMd })
    .from(incidents)
    .where(eq(incidents.id, incidentId))
    .limit(1);
  if (existing[0]?.summaryMd != null) return; // write-once: no-op

  const { summaryMd } = await generateSummary(input, { llm: llm ?? undefined });
  await db.update(incidents).set({ summaryMd }).where(eq(incidents.id, incidentId));
}
