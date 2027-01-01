/**
 * QA MED-dashboard gates: the dashboard component query must be scoped to
 * the signed-in user's pages (ownership join) — no cross-tenant reads.
 */
import { describe, it, expect } from 'vitest';
import { listUserPages, listUserComponents } from '../../src/lib/dashboard/data';
import * as schema from '../../src/lib/db/schema';
import { newId } from '../../src/lib/ids';
import { createTestDb, seedPageAndComponent, seedUser, type TestDb } from '../helpers';

const T0 = 1_780_000_000_000;
const MIN = 60 * 1000;

let db: TestDb | null = null;

/** Lazy shared DB (this file's own worker, fresh per run). */
async function getTestDb(): Promise<TestDb> {
  if (!db) db = (await createTestDb()).db;
  return db;
}

describe('listUserComponents (ownership-scoped)', () => {
  it('returns only the components of the requesting user pages', async () => {
    const testDb = await getTestDb();
    const alice = await seedUser(testDb, 'alice-dash@test.dev');
    const bob = await seedUser(testDb, 'bob-dash@test.dev');

    const alicePageA = await seedPageAndComponent(testDb, alice, 'alice-a', 'API A1', 'http://a1.example/');
    const alicePageB = await seedPageAndComponent(testDb, alice, 'alice-b', 'API A2', 'http://a2.example/');
    const bobPage = await seedPageAndComponent(testDb, bob, 'bob-a', 'API B1', 'http://b1.example/');

    const aliceComps = await listUserComponents(testDb, alice);
    const bobComps = await listUserComponents(testDb, bob);

    expect(aliceComps).toHaveLength(2);
    expect(new Set(aliceComps.map((c) => c.pageId))).toEqual(new Set([alicePageA.pageId, alicePageB.pageId]));

    expect(bobComps).toHaveLength(1);
    expect(bobComps[0]!.pageId).toBe(bobPage.pageId);
    expect(bobComps[0]!.name).toBe('API B1');
    // Cross-tenant leak regression: Bob must never see Alice's components.
    expect(bobComps.every((c) => !aliceComps.some((a) => a.id === c.id))).toBe(true);
  });

  it('orders by creation time deterministically', async () => {
    const testDb = await getTestDb();
    const uid = await seedUser(testDb, 'order-dash@test.dev');
    const pageId = newId(T0);
    await testDb.insert(schema.pages).values({ id: pageId, userId: uid, name: 'Order', slug: 'order-page', createdAt: T0 });
    for (let i = 0; i < 3; i += 1) {
      await testDb.insert(schema.components).values({
        id: newId(T0 + i),
        pageId,
        name: `C${i}`,
        checkUrl: `http://c${i}.example/`,
        lastStatus: null,
        lastCheckedAt: null,
        // Distinct creation times so the ordering assertion is stable.
        createdAt: T0 + i * MIN,
      });
    }
    const comps = await listUserComponents(testDb, uid);
    expect(comps.map((c) => c.name)).toEqual(['C0', 'C1', 'C2']);
  });

  it('returns nothing for a user with no pages, and empty components for empty pages', async () => {
    const testDb = await getTestDb();
    const nobody = await seedUser(testDb, 'nobody-dash@test.dev');
    await expect(listUserComponents(testDb, nobody)).resolves.toEqual([]);
    await expect(listUserPages(testDb, nobody)).resolves.toEqual([]);
  });
});

describe('listUserPages (ownership-scoped)', () => {
  it('returns only the user pages, newest first', async () => {
    const testDb = await getTestDb();
    const carol = await seedUser(testDb, 'carol-dash@test.dev');
    const dave = await seedUser(testDb, 'dave-dash@test.dev');

    // Distinct createdAt values so "newest first" is deterministic even in a
    // fast CI run (same-millisecond inserts would tie).
    await testDb.insert(schema.pages).values({ id: newId(T0), userId: carol, name: 'Old', slug: 'carol-old', createdAt: T0 });
    await testDb.insert(schema.pages).values({ id: newId(T0 + 1), userId: carol, name: 'New', slug: 'carol-new', createdAt: T0 + 5 * MIN });
    await testDb.insert(schema.pages).values({ id: newId(T0 + 2), userId: dave, name: 'Dave', slug: 'dave-page', createdAt: T0 + 2 * MIN });

    const carolPages = await listUserPages(testDb, carol);
    expect(carolPages.map((p) => p.slug)).toEqual(['carol-new', 'carol-old']);
    expect(carolPages.some((p) => p.slug === 'dave-page')).toBe(false);

    const davePages = await listUserPages(testDb, dave);
    expect(davePages.map((p) => p.slug)).toEqual(['dave-page']);
  });
});
