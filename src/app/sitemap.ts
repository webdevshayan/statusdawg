import type { MetadataRoute } from 'next';
import { getDb } from '@/lib/db/client';
import { pages } from '@/lib/db/schema';
import { absoluteUrl } from '@/lib/site';

export const dynamic = 'force-dynamic';

/**
 * sitemap.xml (QA HIGH-SEO): the landing page plus every public status page.
 * Status pages are created continuously, so the route is dynamic and reads
 * the DB per request (cheap: one indexed column scan). A DB failure must
 * NEVER break the sitemap — degrade to the static landing entry.
 */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const entries: MetadataRoute.Sitemap = [
    {
      url: absoluteUrl('/'),
      lastModified: new Date(),
      changeFrequency: 'weekly',
      priority: 1,
    },
  ];
  try {
    const rows = await getDb()
      .select({ slug: pages.slug, createdAt: pages.createdAt })
      .from(pages)
      .orderBy(pages.createdAt);
    for (const row of rows) {
      entries.push({
        url: absoluteUrl(`/status/${row.slug}`),
        lastModified: new Date(row.createdAt),
        changeFrequency: 'daily',
        priority: 0.7,
      });
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(
      JSON.stringify({ level: 'error', msg: 'sitemap: db unavailable, serving landing-only sitemap', error: message }),
    );
  }
  return entries;
}
