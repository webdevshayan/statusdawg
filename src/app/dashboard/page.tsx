/**
 * Dashboard (session-gated): lists the user's status pages with components;
 * creation/deletion flows through the API routes via client components.
 */
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import Link from 'next/link';
import { desc, eq } from 'drizzle-orm';
import { getDb } from '@/lib/db/client';
import { components, pages } from '@/lib/db/schema';
import { getEnv } from '@/lib/env';
import { parseCookies, verifySessionToken } from '@/lib/auth/session';
import PageCreateForm from '../_components/PageCreateForm';
import PageActions from '../_components/PageActions';
import ComponentCreateForm from '../_components/ComponentCreateForm';
import LogoutButton from '../_components/LogoutButton';

export const dynamic = 'force-dynamic';

export default async function DashboardPage() {
  const store = await cookies();
  const session = verifySessionToken(store.get('sd_session')?.value, getEnv().AUTH_SECRET);
  if (!session) redirect('/login');

  const db = getDb();
  const myPages = await db
    .select({ id: pages.id, name: pages.name, slug: pages.slug })
    .from(pages)
    .where(eq(pages.userId, session.uid))
    .orderBy(desc(pages.createdAt));
  const comps = await db
    .select({ id: components.id, pageId: components.pageId, name: components.name, checkUrl: components.checkUrl, lastStatus: components.lastStatus })
    .from(components);

  return (
    <main className="mx-auto max-w-4xl px-4 py-10">
      <div className="mb-8 flex items-center justify-between">
        <h1 className="text-2xl font-bold">Your status pages</h1>
        <LogoutButton />
      </div>

      <PageCreateForm />

      <div className="mt-8 space-y-6">
        {myPages.length === 0 && <p className="text-slate-500">No pages yet — create your first one above.</p>}
        {myPages.map((page) => (
          <section key={page.id} className="rounded-lg border border-slate-200 bg-white p-5">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-lg font-semibold">{page.name}</h2>
                <Link href={`/status/${page.slug}`} className="text-sm text-blue-600">/status/{page.slug}</Link>
              </div>
              <PageActions pageId={page.id} />
            </div>
            <ul className="mt-4 space-y-2 text-sm">
              {comps.filter((c) => c.pageId === page.id).map((component) => (
                <li key={component.id} className="flex items-center justify-between rounded border border-slate-100 px-3 py-2">
                  <span>
                    <span className="font-medium">{component.name}</span>
                    <span className="ml-2 text-slate-400">{component.checkUrl}</span>
                  </span>
                  <span className={component.lastStatus === 'down' ? 'text-red-600' : component.lastStatus === 'up' ? 'text-green-600' : 'text-slate-400'}>
                    {component.lastStatus ?? 'not checked yet'}
                  </span>
                </li>
              ))}
              {comps.filter((c) => c.pageId === page.id).length === 0 && (
                <li className="text-slate-400">No components yet.</li>
              )}
            </ul>
            <ComponentCreateForm pageId={page.id} />
          </section>
        ))}
      </div>
    </main>
  );
}
