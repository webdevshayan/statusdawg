/**
 * QA MED-N+1 gates for the public status read path:
 * 1. snapshot correctness is preserved exactly (uptime, history, incidents,
 *    overall, and the contracts/api.md wire shape);
 * 2. checks/incidents load in a bounded number of statements INDEPENDENT of
 *    component count (<= 3 for checks/incidents; 5 total incl. page+comps).
 */
import { describe, it, expect } from 'vitest';
import { createClient, type Client } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { buildStatusSnapshot, findPageBySlug, toApiShape } from '../../src/lib/status/query';
import * as schema from '../../src/lib/db/schema';
import { newId } from '../../src/lib/ids';
import { createTestDb, seedUser, type TestDb } from '../helpers';

const NOW = 1_780_000_000_000;
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

let db: TestDb | null = null;
let client: Client | null = null;

async function getFixtures(): Promise<{ db: TestDb; client: Client }> {
  if (db && client) return { db, client };
  const created = await createTestDb();
  db = created.db;
  client = created.client;
  return created;
}

async function seedPageWithComponents(
  testDb: TestDb,
  uid: string,
  slug: string,
  componentCount: number,
): Promise<{ pageId: string; componentIds: string[] }> {
  const pageId = newId(NOW);
  await testDb.insert(schema.pages).values({ id: pageId, userId: uid, name: `Page ${slug}`, slug, createdAt: NOW });
  const componentIds: string[] = [];
  for (let i = 0; i < componentCount; i += 1) {
    const componentId = newId(NOW + i);
    componentIds.push(componentId);
    await testDb.insert(schema.components).values({
      id: componentId,
      pageId,
      name: `Component ${i + 1}`,
      checkUrl: `http://${slug}-${i}.example/`,
      lastStatus: 'up',
      lastCheckedAt: NOW,
      createdAt: NOW + i,
    });
  }
  return { pageId, componentIds };
}

async function insertCheck(
  rawClient: Client,
  componentId: string,
  checkedAt: number,
  statusCode: number,
): Promise<void> {
  await rawClient.execute({
    sql: 'INSERT INTO checks (id, component_id, status_code, latency_ms, checked_at) VALUES (?, ?, ?, ?, ?)',
    args: [newId(checkedAt), componentId, statusCode, 100, checkedAt],
  });
}

async function insertIncident(
  rawClient: Client,
  componentId: string,
  startedAt: number,
  resolvedAt: number | null,
  summaryMd: string | null,
): Promise<void> {
  await rawClient.execute({
    sql: 'INSERT INTO incidents (id, component_id, started_at, resolved_at, summary_md, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    args: [newId(startedAt), componentId, startedAt, resolvedAt, summaryMd, startedAt],
  });
}

/** Proxy the client and count `execute` calls made through a drizzle Db. */
function makeCountingDb(rawClient: Client): { db: TestDb; count: () => number } {
  let calls = 0;
  const proxy = new Proxy(rawClient, {
    get(target, prop, receiver) {
      if (prop === 'execute') {
        return (...args: Parameters<Client['execute']>) => {
          calls += 1;
          return target.execute(...args);
        };
      }
      const value = Reflect.get(target, prop, receiver);
      return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(target) : value;
    },
  });
  return { db: drizzle(proxy, { schema }) as TestDb, count: () => calls };
}

describe('buildStatusSnapshot correctness (shape unchanged)', () => {
  it('computes uptime, history, incidents and overall exactly as before', async () => {
    const { db: testDb, client: rawClient } = await getFixtures();
    const uid = await seedUser(testDb, 'snapshot@test.dev');
    const { componentIds } = await seedPageWithComponents(testDb, uid, 'snap-acme', 3);
    const [busy, sparseOld, freshNew] = componentIds;

    // busy: 60 in-window checks, every 5th failing -> 80.00% uptime.
    for (let i = 0; i < 60; i += 1) {
      await insertCheck(rawClient, busy!, NOW - i * 2 * HOUR, i % 5 === 0 ? 500 : 200);
    }
    // sparse-old: only ancient checks (outside the 30d window).
    for (let i = 0; i < 3; i += 1) {
      await insertCheck(rawClient, sparseOld!, NOW - (40 + i) * DAY, 200);
    }
    // fresh-new: a few fresh checks, all passing.
    for (let i = 0; i < 3; i += 1) {
      await insertCheck(rawClient, freshNew!, NOW - (i + 1) * HOUR, 200);
    }

    // Incidents: open on busy (in window), resolved on fresh-new (in window),
    // ancient open on sparse-old (outside window -> flag only, not listed).
    await insertIncident(rawClient, busy!, NOW - 1 * DAY, null, 'busy is down');
    await insertIncident(rawClient, freshNew!, NOW - 2 * DAY, NOW - 1 * DAY, 'fresh recovered');
    await insertIncident(rawClient, sparseOld!, NOW - 40 * DAY, null, 'ancient outage');

    const snapshot = await buildStatusSnapshot(testDb, 'snap-acme', NOW);
    expect(snapshot).not.toBeNull();
    const snap = snapshot!;

    expect(snap.overall).toBe('down'); // two open incidents
    expect(snap.slug).toBe('snap-acme');
    expect(snap.pageName).toBe('Page snap-acme');

    const byName = new Map(snap.components.map((c) => [c.name, c]));
    const busyC = byName.get('Component 1')!;
    const sparseC = byName.get('Component 2')!;
    const freshC = byName.get('Component 3')!;

    expect(busyC.uptime30d).toBe(80); // 48/60 -> 80.00 (2dp)
    expect(busyC.history).toHaveLength(50); // capped at last 50
    expect(busyC.history[0]!.checkedAt).toBe(NOW); // newest first
    expect(busyC.openIncidentSince).toBe(NOW - 1 * DAY);

    expect(sparseC.uptime30d).toBeNull(); // no in-window data
    expect(sparseC.history).toHaveLength(3); // top-up query for sparse comps
    expect(sparseC.history[0]!.checkedAt).toBe(NOW - 40 * DAY); // still newest first
    expect(sparseC.openIncidentSince).toBe(NOW - 40 * DAY); // open incidents ignore the window

    expect(freshC.uptime30d).toBe(100);
    expect(freshC.history).toHaveLength(3);
    expect(freshC.openIncidentSince).toBeNull();

    // Only in-window incidents are listed, newest first; ancient open excluded.
    expect(snap.incidents.map((i) => i.summaryMd)).toEqual(['busy is down', 'fresh recovered']);
    expect(snap.incidents[0]!.componentName).toBe('Component 1');
    expect(snap.incidents[1]!.resolvedAt).toBe(NOW - 1 * DAY);
  });

  it('maps to the exact contracts/api.md wire shape', async () => {
    const { db: testDb, client: rawClient } = await getFixtures();
    const uid = await seedUser(testDb, 'wire@test.dev');
    const { componentIds } = await seedPageWithComponents(testDb, uid, 'wire-acme', 1);
    await insertCheck(rawClient, componentIds[0]!, NOW - HOUR, 200);
    await insertIncident(rawClient, componentIds[0]!, NOW - 2 * HOUR, NOW - HOUR, 'blip');

    const snapshot = await buildStatusSnapshot(testDb, 'wire-acme', NOW);
    const wire = toApiShape(snapshot!);
    expect(Object.keys(wire).sort()).toEqual(
      ['components', 'generated_at', 'incidents', 'overall', 'page_name', 'slug'],
    );
    expect(Object.keys(wire.components[0]).sort()).toEqual(
      ['last_checked_at', 'name', 'open_incident_since', 'status', 'uptime_30d'],
    );
    expect(Object.keys(wire.incidents[0]).sort()).toEqual(
      ['component', 'resolved_at', 'started_at', 'summary_md'],
    );
  });

  it('returns null for an unknown slug and an empty snapshot for a page with no components', async () => {
    const { db: testDb } = await getFixtures();
    const uid = await seedUser(testDb, 'empty@test.dev');
    await seedPageWithComponents(testDb, uid, 'empty-page', 0);

    await expect(buildStatusSnapshot(testDb, 'no-such-slug', NOW)).resolves.toBeNull();
    const snap = await buildStatusSnapshot(testDb, 'empty-page', NOW);
    expect(snap!.components).toEqual([]);
    expect(snap!.incidents).toEqual([]);
    expect(snap!.overall).toBe('up');
    await expect(findPageBySlug(testDb, 'empty-page')).resolves.toBeTruthy();
  });
});

describe('buildStatusSnapshot batching (QA N+1)', () => {
  it('statement count is independent of component count (dense and sparse)', async () => {
    const { db: testDb, client: rawClient } = await getFixtures();
    const uid = await seedUser(testDb, 'batch@test.dev');

    async function seedDense(slug: string, comps: number): Promise<void> {
      const { componentIds } = await seedPageWithComponents(testDb, uid, slug, comps);
      for (const componentId of componentIds) {
        for (let i = 0; i < 60; i += 1) {
          await insertCheck(rawClient, componentId, NOW - i * 2 * HOUR, 200);
        }
      }
    }
    async function seedSparse(slug: string, comps: number): Promise<void> {
      const { componentIds } = await seedPageWithComponents(testDb, uid, slug, comps);
      for (const componentId of componentIds) {
        for (let i = 0; i < 3; i += 1) {
          await insertCheck(rawClient, componentId, NOW - (40 + i) * DAY, 200);
        }
      }
    }

    await seedDense('dense-3', 3);
    await seedDense('dense-6', 6);
    await seedSparse('sparse-2', 2);
    await seedSparse('sparse-6', 6);

    const countedDense3 = makeCountingDb(rawClient);
    await buildStatusSnapshot(countedDense3.db, 'dense-3', NOW);
    const countedDense6 = makeCountingDb(rawClient);
    await buildStatusSnapshot(countedDense6.db, 'dense-6', NOW);
    const countedSparse2 = makeCountingDb(rawClient);
    await buildStatusSnapshot(countedSparse2.db, 'sparse-2', NOW);
    const countedSparse6 = makeCountingDb(rawClient);
    await buildStatusSnapshot(countedSparse6.db, 'sparse-6', NOW);

    // 5 total statements: page + components + window checks + incidents
    // (dense). Statement count does NOT grow with component count.
    expect(countedDense3.count()).toBe(countedDense6.count());
    expect(countedDense3.count()).toBeLessThanOrEqual(5);
    // Sparse pages add exactly ONE batched history statement.
    expect(countedSparse2.count()).toBe(countedSparse6.count());
    expect(countedSparse2.count()).toBe(countedDense3.count() + 1);
  });
});
