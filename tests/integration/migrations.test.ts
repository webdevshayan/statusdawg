/**
 * Migration gates (contracts/data.md): up -> down -> up ends
 * schema-identical; down on a populated DB is lossy but never errors.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import path from 'node:path';
import type { Client } from '@libsql/client';
import { createTestDb, seedUser, seedPageAndComponent } from '../helpers';
import { migrateUp, migrateDown, schemaFingerprint } from '../../src/lib/db/migrate';

const DRIZZLE_DIR = path.resolve(process.cwd(), 'drizzle');

describe('reversible migrations on file: SQLite', () => {
  let client: Client;
  let dbRef: Awaited<ReturnType<typeof createTestDb>>;

  beforeEach(async () => {
    dbRef = await createTestDb();
    client = dbRef.client;
  });

  it('up -> down -> up ends schema-identical to the first up', async () => {
    const fingerprint1 = await schemaFingerprint(client);
    const reverted = await migrateDown(client, DRIZZLE_DIR);
    expect(reverted).toBe('0000_init.sql');
    const fingerprintEmpty = await schemaFingerprint(client);
    expect(fingerprintEmpty).not.toBe(fingerprint1);
    expect(fingerprintEmpty).toBe(''); // nothing left after down
    const applied = await migrateUp(client, DRIZZLE_DIR);
    expect(applied).toEqual(['0000_init.sql']);
    const fingerprint2 = await schemaFingerprint(client);
    expect(fingerprint2).toBe(fingerprint1);
  });

  it('second up is a no-op (journal prevents re-application)', async () => {
    const applied = await migrateUp(client, DRIZZLE_DIR);
    expect(applied).toEqual([]);
  });

  it('all contract tables and the single-open partial index exist after up', async () => {
    const tables = await client.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'");
    const names = tables.rows.map((r) => String(r.name));
    for (const table of ['users', 'pages', 'components', 'checks', 'incidents', 'subscribers', 'alerts']) {
      expect(names).toContain(table);
    }
    const indexes = await client.execute("SELECT name, sql FROM sqlite_master WHERE type='index' AND name='incidents_one_open_key'");
    expect(indexes.rows).toHaveLength(1);
    expect(String(indexes.rows[0]!.sql)).toContain('WHERE');
  });

  it('down on a populated DB does not error (lossy by design)', async () => {
    const userId = await seedUser(dbRef.db, 'down@test.dev');
    await seedPageAndComponent(dbRef.db, userId, 'down-test', 'API', 'https://api.example.com');
    await expect(migrateDown(client, DRIZZLE_DIR)).resolves.toBe('0000_init.sql');
    const tables = await client.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'");
    const names = tables.rows.map((r) => String(r.name));
    expect(names).not.toContain('users');
    expect(names).not.toContain('pages');
  });
});
