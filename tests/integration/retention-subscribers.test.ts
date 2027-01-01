/**
 * QA MED-unbounded gates: the cron prune sweep deletes UNVERIFIED
 * subscribers older than 30 days (strictly older; boundary kept) and keeps
 * verified subscribers no matter their age. Incidents are never pruned
 * (documented slow-growth decision).
 */
import { describe, it, expect } from 'vitest';
import { runPrune, SUBSCRIBERS_UNVERIFIED_RETENTION_MS } from '../../src/lib/db/retention';
import { createTestDb, type TestDb } from '../helpers';
import { newId } from '../../src/lib/ids';

const NOW = 1_780_000_000_000;
const DAY = 24 * 60 * 60 * 1000;

let db: TestDb | null = null;
let client: import('@libsql/client').Client | null = null;

async function getFixtures() {
  if (db && client) return { db, client };
  const created = await createTestDb();
  db = created.db;
  client = created.client;
  return created;
}

async function seedSubscriber(
  email: string,
  ageDays: number,
  verifiedAt: number | null,
): Promise<void> {
  const fixtures = await getFixtures();
  const page = await fixtures.client.execute({ sql: 'SELECT id FROM pages LIMIT 1', args: [] });
  let pageId = String(page.rows[0]?.id ?? '');
  if (pageId === '') {
    const uid = newId(NOW);
    await fixtures.client.batch([
      { sql: 'INSERT INTO users (id, email, password_hash, created_at) VALUES (?, ?, ?, ?)', args: [uid, `${email}@ret.test`, 'scrypt$seed$seed', NOW] },
      { sql: 'INSERT INTO pages (id, user_id, name, slug, created_at) VALUES (?, ?, ?, ?, ?)', args: [newId(NOW + 1), uid, 'ret page', 'ret-page', NOW] },
    ], 'write');
    pageId = String((await fixtures.client.execute({ sql: 'SELECT id FROM pages LIMIT 1', args: [] })).rows[0]!.id);
  }
  await fixtures.client.execute({
    sql: 'INSERT INTO subscribers (id, page_id, email, verified_at, verify_token, verify_expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    args: [newId(NOW + ageDays), pageId, email, verifiedAt, `tok-${email}`, NOW + DAY, NOW - ageDays * DAY],
  });
}

describe('unverified subscriber sweep (30 days)', () => {
  it('constant matches the QA decision (30 days)', () => {
    expect(SUBSCRIBERS_UNVERIFIED_RETENTION_MS).toBe(30 * DAY);
  });

  it('deletes unverified rows older than 30d, keeps boundary and verified rows', async () => {
    const { client: rawClient } = await getFixtures();
    // Four unverified subscribers at different ages...
    await seedSubscriber('old29@x.dev', 29, null); // kept (boundary)
    await seedSubscriber('old30@x.dev', 30, null); // kept (strictly-older rule)
    await seedSubscriber('old31@x.dev', 31, null); // pruned
    await seedSubscriber('old365@x.dev', 365, null); // pruned
    // ...plus a verified one older than all of them: kept (real data).
    await seedSubscriber('verified-old@x.dev', 365, NOW - 365 * DAY);

    const result = await runPrune(rawClient, NOW);
    expect(result.error).toBeNull();

    const remaining = await rawClient.execute({ sql: 'SELECT email FROM subscribers ORDER BY email', args: [] });
    const emails = remaining.rows.map((r) => String(r.email)).sort();
    expect(emails).toEqual(['old29@x.dev', 'old30@x.dev', 'verified-old@x.dev']);
    // Two stale rows were swept and counted.
    expect(result.prunedRows).toBe(2);
  });

  it('incidents are never pruned by the sweep', async () => {
    const { client: rawClient } = await getFixtures();
    const before = await rawClient.execute({ sql: 'SELECT COUNT(*) AS n FROM incidents', args: [] });
    const uid = newId(NOW + 999);
    const pageId = newId(NOW + 1000);
    const componentId = newId(NOW + 1001);
    const incidentId = newId(NOW + 1002);
    await rawClient.batch([
      { sql: 'INSERT INTO users (id, email, password_hash, created_at) VALUES (?, ?, ?, ?)', args: [uid, 'incident-keep@x.dev', 'scrypt$seed$seed', NOW] },
      { sql: 'INSERT INTO pages (id, user_id, name, slug, created_at) VALUES (?, ?, ?, ?, ?)', args: [pageId, uid, 'ik', 'incident-keep', NOW] },
      { sql: 'INSERT INTO components (id, page_id, name, check_url, last_status, last_checked_at, created_at) VALUES (?, ?, ?, ?, NULL, NULL, ?)', args: [componentId, pageId, 'API', 'http://ik.example/', NOW] },
      { sql: 'INSERT INTO incidents (id, component_id, started_at, resolved_at, summary_md, created_at) VALUES (?, ?, ?, NULL, NULL, ?)', args: [incidentId, componentId, NOW - 400 * DAY, NOW - 400 * DAY] },
    ], 'write');
    await runPrune(rawClient, NOW);
    const after = await rawClient.execute({ sql: 'SELECT COUNT(*) AS n FROM incidents', args: [] });
    expect(Number(after.rows[0]!.n)).toBeGreaterThanOrEqual(Number(before.rows[0]!.n) + 1);
  });
});
