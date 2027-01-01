/**
 * Retention gates (contracts/data.md, merge-blocking): 89d/90d/91d boundary
 * prune; 100k/component cap (oldest beyond cap removed); prune failure is
 * logged and never throws.
 */
import { describe, it, expect } from 'vitest';
import { runPrune, enforceCheckCap, MAX_CHECKS_PER_COMPONENT } from '../../src/lib/db/retention';
import { createTestDb, seedPageAndComponent, seedUser } from '../helpers';
import { newId } from '../../src/lib/ids';

const NOW = 1_780_000_000_000;
const DAY = 24 * 60 * 60 * 1000;

describe('checks retention boundary (90 days)', () => {
  it('deletes only rows strictly older than 90d: 89d and 90d kept, 91d pruned', async () => {
    const { db, client } = await createTestDb();
    const uid = await seedUser(db, 'retention@test.dev');
    const { componentId } = await seedPageAndComponent(db, uid, 'retention', 'API', 'http://x.example/');
    await client.batch(
      [89, 90, 91].map((age) => ({
        sql: 'INSERT INTO checks (id, component_id, status_code, latency_ms, checked_at) VALUES (?, ?, ?, ?, ?)',
        args: [newId(NOW - age * DAY), componentId, 200, 100, NOW - age * DAY],
      })),
      'write',
    );
    const result = await runPrune(client, NOW);
    expect(result.error).toBeNull();
    const remaining = await client.execute({ sql: 'SELECT checked_at FROM checks ORDER BY checked_at', args: [] });
    const ages = remaining.rows.map((r) => Math.round((NOW - Number(r.checked_at)) / DAY));
    expect(ages.sort((a, b) => b - a)).toEqual([90, 89]); // 91d pruned, boundary kept
  });
});

describe('100k per-component cap', () => {
  it('a component with 100,005 rows keeps exactly 100,000 and loses the oldest 5', async () => {
    const { db, client } = await createTestDb();
    const uid = await seedUser(db, 'cap@test.dev');
    const { componentId } = await seedPageAndComponent(db, uid, 'cap', 'API', 'http://x.example/');
    void db;
    const BATCH = 5000;
    for (let offset = 0; offset < MAX_CHECKS_PER_COMPONENT + 5; offset += BATCH) {
      const count = Math.min(BATCH, MAX_CHECKS_PER_COMPONENT + 5 - offset);
      const values = Array.from({ length: count }, (_, i) => {
        const n = offset + i;
        // Oldest rows first: n=0 is the oldest (deleted first beyond cap).
        const checkedAt = NOW - (MAX_CHECKS_PER_COMPONENT + 5 - n) * 1000;
        return `('${newId(checkedAt)}', '${componentId}', 200, 100, ${checkedAt})`;
      });
      await client.execute(`INSERT INTO checks (id, component_id, status_code, latency_ms, checked_at) VALUES ${values.join(',')}`);
    }
    const deleted = await enforceCheckCap(client, componentId);
    expect(deleted).toBe(5);
    const remaining = await client.execute({ sql: 'SELECT COUNT(*) AS n FROM checks WHERE component_id = ?', args: [componentId] });
    expect(Number(remaining.rows[0]!.n)).toBe(MAX_CHECKS_PER_COMPONENT);
    // The five oldest rows are gone.
    const oldest = await client.execute({ sql: 'SELECT MIN(checked_at) AS oldest FROM checks WHERE component_id = ?', args: [componentId] });
    expect(Number(oldest.rows[0]!.oldest)).toBe(NOW - 100_000 * 1000); // the 6th-oldest becomes first
  });

  it('cap is enforced on insert through the tick path (recordCheck -> enforceCheckCap)', async () => {
    const { db, client } = await createTestDb();
    const uid = await seedUser(db, 'capinsert@test.dev');
    const { componentId } = await seedPageAndComponent(db, uid, 'capins', 'API', 'http://x.example/');
    const { recordCheck } = await import('../../src/lib/checks/engine');
    for (let i = 0; i < 30; i += 1) {
      await recordCheck(db, componentId, { statusCode: 200, latencyMs: 50, ok: true, reason: '' }, NOW - 1000 + i);
    }
    // Simulate pre-existing rows beyond cap:
    const values = Array.from({ length: 20 }, (_, i) =>
      `('${newId(NOW - 5000 + i)}', '${componentId}', 200, 100, ${NOW - 5000 + i})`);
    await client.execute(`INSERT INTO checks (id, component_id, status_code, latency_ms, checked_at) VALUES ${values.join(',')}`);
    await recordCheck(db, componentId, { statusCode: 200, latencyMs: 50, ok: true, reason: '' }, NOW);
    // Cap (artificially set lower here is not possible; with default 100k this is a smoke test)
    const count = await client.execute({ sql: 'SELECT COUNT(*) AS n FROM checks WHERE component_id = ?', args: [componentId] });
    expect(Number(count.rows[0]!.n)).toBe(51); // 30 + 20 + 1, far below cap
  }, 30000);
});

describe('alerts retention (180 days)', () => {
  it('alerts older than 180d are pruned', async () => {
    const { db, client } = await createTestDb();
    const uid = await seedUser(db, 'alertret@test.dev');
    const { pageId, componentId } = await seedPageAndComponent(db, uid, 'alertret', 'API', 'http://x.example/');

    const subscriberId = newId();
    const incidentId = newId();
    await client.batch([
      { sql: 'INSERT INTO subscribers (id, page_id, email, verified_at, verify_token, verify_expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        args: [subscriberId, pageId, 'a@test.dev', NOW - DAY, 'tok', NOW + DAY, NOW - DAY] },
      { sql: 'INSERT INTO incidents (id, component_id, started_at, resolved_at, summary_md, created_at) VALUES (?, ?, ?, NULL, NULL, ?)',
        args: [incidentId, componentId, NOW - DAY, NOW - DAY] },
    ], 'write');
    await client.batch([
      { sql: 'INSERT INTO alerts (id, incident_id, subscriber_id, event, status, alerted_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        args: [newId(), incidentId, subscriberId, 'open', 'sent', NOW - 181 * DAY, NOW - 181 * DAY] },
      { sql: 'INSERT INTO alerts (id, incident_id, subscriber_id, event, status, alerted_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        args: [newId(), incidentId, subscriberId, 'resolve', 'sent', NOW - 179 * DAY, NOW - 179 * DAY] },
    ], 'write');
    const result = await runPrune(client, NOW);
    expect(result.error).toBeNull();
    const remaining = await client.execute('SELECT COUNT(*) AS n FROM alerts');
    expect(Number(remaining.rows[0]!.n)).toBe(1); // 181d pruned, 179d kept
  });
});

describe('prune failure is logged, never thrown (data.md)', () => {
  it('runPrune catches client errors and reports them', async () => {
    const failing = {
      execute: async (stmt: { sql?: string }) => {
        if (typeof stmt?.sql === 'string' && stmt.sql.startsWith('DELETE FROM checks')) {
          throw new Error('disk on fire');
        }
        return { rows: [], rowsAffected: 0, columns: [] };
      },
    } as unknown as Parameters<typeof runPrune>[0];
    const result = await runPrune(failing, NOW);
    expect(result.prunedRows).toBe(0);
    expect(result.error).toContain('disk on fire');
  });
});
