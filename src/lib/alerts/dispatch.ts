/**
 * Alert dispatch (M6 / ADR-004): on incident open/resolve, insert one alert
 * row per VERIFIED subscriber (unique triple = idempotent re-dispatch), then
 * attempt delivery through the provider. Absent provider -> rows stay
 * `pending` with `alerted_at` null; configured provider updates them.
 * Unverified subscribers (verified_at null) are never alerted (security §3).
 */
import { and, eq, isNotNull } from 'drizzle-orm';
import type { Db } from '../db/client.ts';
import { alerts, incidents, subscribers, components, pages } from '../db/schema.ts';
import { newId } from '../ids.ts';
import type { AlertProvider, AlertMessage } from './provider.ts';

export interface DispatchOutcome {
  alertsPending: number;
}

interface IncidentContext {
  pageId: string;
  pageName: string;
  componentName: string;
  summaryMd: string | null;
}

interface Recipient {
  id: string;
  email: string;
}

/**
 * Dispatch an `open`/`resolve` event for an incident to all verified
 * subscribers of the owning page. Idempotent per (incident, subscriber,
 * event). Returns the number of rows left pending delivery.
 */
export async function dispatchIncidentAlerts(
  db: Db,
  incidentId: string,
  event: 'open' | 'resolve',
  provider: AlertProvider,
  nowMs: number,
): Promise<DispatchOutcome> {
  const incident = await loadIncidentContext(db, incidentId);
  if (!incident) return { alertsPending: 0 };
  const recipients = await verifiedSubscribers(db, incident.pageId);
  let pending = 0;

  for (const recipient of recipients) {
    const inserted = await db
      .insert(alerts)
      .values({
        id: newId(nowMs),
        incidentId,
        subscriberId: recipient.id,
        event,
        status: 'pending',
        alertedAt: null,
        createdAt: nowMs,
      })
      .onConflictDoNothing()
      .returning({ id: alerts.id });
    const alertId = inserted[0]?.id;
    if (!alertId) continue; // already dispatched (unique triple)

    const result = await provider.send(buildMessage(incident, event, recipient.email));
    if (result === 'pending') {
      pending += 1; // stays pending, alerted_at null (ADR-004)
    } else {
      await db.update(alerts).set({ status: result, alertedAt: nowMs }).where(eq(alerts.id, alertId));
    }
  }
  return { alertsPending: pending };
}

async function loadIncidentContext(db: Db, incidentId: string): Promise<IncidentContext | null> {
  const rows = await db
    .select({
      pageId: pages.id,
      pageName: pages.name,
      componentName: components.name,
      summaryMd: incidents.summaryMd,
    })
    .from(incidents)
    .innerJoin(components, eq(components.id, incidents.componentId))
    .innerJoin(pages, eq(pages.id, components.pageId))
    .where(eq(incidents.id, incidentId))
    .limit(1);
  return rows[0] ?? null;
}

/** Verified subscribers only — unverified rows never receive alerts. */
async function verifiedSubscribers(db: Db, pageId: string): Promise<Recipient[]> {
  return db
    .select({ id: subscribers.id, email: subscribers.email })
    .from(subscribers)
    .where(and(eq(subscribers.pageId, pageId), isNotNull(subscribers.verifiedAt)));
}

function buildMessage(incident: IncidentContext, event: 'open' | 'resolve', to: string): AlertMessage {
  return {
    to,
    event,
    componentName: incident.componentName,
    pageName: incident.pageName,
    summaryMd: incident.summaryMd,
  };
}
