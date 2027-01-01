/**
 * Dashboard data access (QA MED): the components query used to load EVERY
 * component in the database and filter by page id in JS — a cross-tenant
 * read that grew with total usage. Both queries are now scoped to the
 * signed-in user's pages via an ownership join (pages.user_id = uid).
 */
import { desc, eq } from 'drizzle-orm';
import type { Db } from '../db/client.ts';
import { components, pages } from '../db/schema.ts';

export interface DashboardPage {
  id: string;
  name: string;
  slug: string;
}

export interface DashboardComponent {
  id: string;
  pageId: string;
  name: string;
  checkUrl: string;
  lastStatus: string | null;
}

/** The user's own status pages, newest first. */
export async function listUserPages(db: Db, userId: string): Promise<DashboardPage[]> {
  return db
    .select({ id: pages.id, name: pages.name, slug: pages.slug })
    .from(pages)
    .where(eq(pages.userId, userId))
    .orderBy(desc(pages.createdAt));
}

/**
 * Components belonging to the user's pages ONLY (ownership-scoped join);
 * the dashboard still groups them by page in memory. Ordered by creation
 * time for stable rendering.
 */
export async function listUserComponents(db: Db, userId: string): Promise<DashboardComponent[]> {
  return db
    .select({
      id: components.id,
      pageId: components.pageId,
      name: components.name,
      checkUrl: components.checkUrl,
      lastStatus: components.lastStatus,
    })
    .from(components)
    .innerJoin(pages, eq(components.pageId, pages.id))
    .where(eq(pages.userId, userId))
    .orderBy(components.createdAt);
}
