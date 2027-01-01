/**
 * Owner-scoped loaders (contracts/api.md): foreign or missing ids return
 * null -> handlers answer 404 `not_found` (no existence leak — 404 not 403).
 */
import { eq } from 'drizzle-orm';
import { getDb } from '@/lib/db/client';
import { components, pages } from '@/lib/db/schema';

export interface OwnedPage {
  id: string;
  userId: string;
  name: string;
  slug: string;
  createdAt: number;
}

export interface OwnedComponent {
  id: string;
  pageId: string;
  name: string;
  checkUrl: string;
  lastStatus: string | null;
  lastCheckedAt: number | null;
  createdAt: number;
}

/** Load a page owned by `userId`, or null (also null for other users' pages). */
export async function loadOwnedPage(pageId: string, userId: string): Promise<OwnedPage | null> {
  const db = getDb();
  const rows = await db.select().from(pages).where(eq(pages.id, pageId)).limit(1);
  const page = rows[0];
  if (!page || page.userId !== userId) return null;
  return page;
}

/**
 * Load a component owned by `userId` (via its page), or null. Joins through
 * pages so ownership checks cannot be bypassed by component ids.
 */
export async function loadOwnedComponent(componentId: string, userId: string): Promise<OwnedComponent | null> {
  const db = getDb();
  const rows = await db
    .select({
      id: components.id,
      pageId: components.pageId,
      name: components.name,
      checkUrl: components.checkUrl,
      lastStatus: components.lastStatus,
      lastCheckedAt: components.lastCheckedAt,
      createdAt: components.createdAt,
      userId: pages.userId,
    })
    .from(components)
    .innerJoin(pages, eq(pages.id, components.pageId))
    .where(eq(components.id, componentId))
    .limit(1);
  const row = rows[0];
  if (!row || row.userId !== userId) return null;
  const { userId: _owner, ...component } = row;
  void _owner;
  return component;
}
