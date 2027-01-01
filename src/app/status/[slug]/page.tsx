/**
 * Public status page (M5): overall + per-component status, 30d uptime,
 * recent check history, sanitized incident summaries. Server-rendered; the
 * CSP and cache headers for /status/* live in next.config.ts.
 */
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getDb } from '@/lib/db/client';
import { buildStatusSnapshot, findPageBySlug, type StatusSnapshot } from '@/lib/status/query';
import { renderSummaryHtml } from '@/lib/md/render';
import { absoluteUrl } from '@/lib/site';

export const dynamic = 'force-dynamic';

interface Props {
  params: Promise<{ slug: string }>;
}

/**
 * Per-page SEO metadata (QA HIGH-SEO): title/description from the page name,
 * canonical URL, Open Graph. Unknown slugs get a noindex title so the 404
 * never enters a search index. Runs at request time only (dynamic page).
 */
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const page = await findPageBySlug(getDb(), slug);
  if (!page) {
    return {
      title: 'Status page not found — StatusDawg',
      robots: { index: false, follow: false },
    };
  }
  const title = `${page.name} — Status — StatusDawg`;
  const description =
    `Current status, 30-day uptime and recent incidents for ${page.name} ` +
    '— powered by StatusDawg.';
  const canonical = absoluteUrl(`/status/${page.slug}`);
  return {
    title,
    description,
    alternates: { canonical },
    openGraph: {
      title,
      description,
      url: canonical,
      siteName: 'StatusDawg',
      type: 'website',
    },
  };
}

export default async function StatusPage({ params }: Props) {
  const { slug } = await params;
  const snapshot = await buildStatusSnapshot(getDb(), slug, Date.now());
  if (!snapshot) notFound();
  return <StatusView snapshot={snapshot} />;
}

function StatusView({ snapshot }: { snapshot: StatusSnapshot }) {
  return (
    <main className="mx-auto max-w-3xl px-4 py-10">
      <header className="mb-8">
        <p className="text-sm text-slate-500">status page</p>
        <h1 className="text-3xl font-bold">{snapshot.pageName}</h1>
        <OverallBadge overall={snapshot.overall} />
      </header>

      <section className="mb-10 space-y-4">
        <h2 className="text-xl font-semibold">Components</h2>
        {snapshot.components.length === 0 && (
          <p className="text-slate-500">No components are being monitored yet.</p>
        )}
        {snapshot.components.map((component) => (
          <ComponentCard key={component.name} component={component} />
        ))}
      </section>

      <section className="space-y-4">
        <h2 className="text-xl font-semibold">Incidents</h2>
        {snapshot.incidents.length === 0 && (
          <p className="text-slate-500">No incidents in the last 30 days.</p>
        )}
        {snapshot.incidents.map((incident) => (
          <IncidentCard key={`${incident.componentName}-${incident.startedAt}`} incident={incident} />
        ))}
      </section>

      <footer className="mt-12 text-xs text-slate-400">
        Checks run continuously. Snapshot at {new Date(snapshot.generatedAt).toISOString()}.
        JSON mirror: /status/{snapshot.slug}/api
      </footer>
    </main>
  );
}

function OverallBadge({ overall }: { overall: 'up' | 'down' }) {
  const cls = overall === 'up' ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-800';
  return (
    <span className={`mt-2 inline-block rounded px-3 py-1 text-sm font-semibold ${cls}`}>
      {overall === 'up' ? 'All systems operational' : 'Active incident'}
    </span>
  );
}

function ComponentCard({ component }: { component: { name: string; status: string | null; uptime30d: number | null; lastCheckedAt: number | null; history: Array<{ checkedAt: number; statusCode: number | null }> } }) {
  const statusLabel = component.status ?? 'never checked';
  const statusCls =
    component.status === 'up' ? 'text-green-700' : component.status === 'down' ? 'text-red-700' : 'text-slate-400';
  return (
    <div className="rounded-lg border border-slate-200 p-4">
      <div className="flex items-center justify-between">
        <span className="font-medium">{component.name}</span>
        <span className={`text-sm font-semibold ${statusCls}`}>{statusLabel}</span>
      </div>
      <div className="mt-2 text-sm text-slate-500">
        30-day uptime: {component.uptime30d === null ? 'no data yet' : `${component.uptime30d.toFixed(2)}%`}
        {component.lastCheckedAt !== null && (
          <> &middot; last checked {new Date(component.lastCheckedAt).toISOString()}</>
        )}
      </div>
      <HistoryDots history={component.history} />
    </div>
  );
}

function HistoryDots({ history }: { history: Array<{ checkedAt: number; statusCode: number | null }> }) {
  const dots = [...history].reverse().slice(-40);
  if (dots.length === 0) return null;
  return (
    <div className="mt-3 flex gap-1">
      {dots.map((check) => {
        const ok = check.statusCode !== null && check.statusCode >= 200 && check.statusCode < 300;
        return (
          <span
            key={check.checkedAt}
            title={`${new Date(check.checkedAt).toISOString()} ${check.statusCode ?? 'network error'}`}
            className={`inline-block h-2.5 w-2.5 rounded-full ${ok ? 'bg-green-500' : 'bg-red-500'}`}
          />
        );
      })}
    </div>
  );
}

function IncidentCard({ incident }: { incident: { componentName: string; startedAt: number; resolvedAt: number | null; summaryMd: string | null } }) {
  return (
    <div className="rounded-lg border border-slate-200 p-4">
      <div className="flex items-center justify-between">
        <span className="font-medium">{incident.componentName}</span>
        <span className={`text-sm ${incident.resolvedAt === null ? 'text-red-700 font-semibold' : 'text-slate-500'}`}>
          {incident.resolvedAt === null ? 'ongoing' : 'resolved'}
        </span>
      </div>
      <p className="mt-1 text-xs text-slate-400">
        started {new Date(incident.startedAt).toISOString()}
        {incident.resolvedAt !== null && <> &middot; resolved {new Date(incident.resolvedAt).toISOString()}</>}
      </p>
      {incident.summaryMd !== null && (
        // Sanitized server-side: allowlist tags only, http/https hrefs,
        // rel="nofollow noopener" forced (contracts/security.md §2).
        <div className="prose prose-sm mt-3" dangerouslySetInnerHTML={{ __html: renderSummaryHtml(incident.summaryMd) }} />
      )}
    </div>
  );
}
