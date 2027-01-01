/**
 * Reversible migration runner (contracts/data.md). Applies plain SQL files in
 * lexicographic order from a migrations directory, tracking them in a
 * `schema_migrations` journal. `down` reverts the most recent applied
 * migration using its hand-written counterpart in `<dir>/down/`.
 * Works identically against file: SQLite and remote Turso (orchestrator
 * decision 3) — no drizzle-kit metadata required at runtime.
 */
import { readdirSync } from 'node:fs';
import path from 'node:path';
import type { Client } from '@libsql/client';

const JOURNAL_CREATE =
  'CREATE TABLE IF NOT EXISTS schema_migrations (' +
  'name TEXT PRIMARY KEY, applied_at INTEGER NOT NULL)';

const JOURNAL_TABLE = 'schema_migrations';

/** Name every SQL migration file in `dir` (root level, .sql only), sorted. */
export function listUpMigrations(dir: string): string[] {
  return readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort();
}

async function appliedNames(client: Client): Promise<string[]> {
  const res = await client.execute(`SELECT name FROM ${JOURNAL_TABLE} ORDER BY name`);
  return res.rows.map((r) => String(r.name));
}

async function runSql(client: Client, sqlText: string): Promise<void> {
  // drizzle-kit emits `--> statement-breakpoint` between statements; our
  // hand-written down scripts use the same separator.
  const statements = sqlText.split('--> statement-breakpoint').filter((s) => s.trim().length > 0);
  if (statements.length > 0) await client.batch(statements, 'write');
}

/** Apply every not-yet-applied up migration in order. Returns applied names. */
export async function migrateUp(client: Client, dir: string): Promise<string[]> {
  await client.execute(JOURNAL_CREATE);
  const done = new Set(await appliedNames(client));
  const applied: string[] = [];
  for (const file of listUpMigrations(dir)) {
    if (done.has(file)) continue;
    const sqlText = await import('node:fs').then((fs) =>
      fs.readFileSync(path.join(dir, file), 'utf8'),
    );
    await runSql(client, sqlText);
    await client.execute({
      sql: 'INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)',
      args: [file, Date.now()],
    });
    applied.push(file);
  }
  return applied;
}

/**
 * Revert the most recently applied migration using `<dir>/down/<name>`.
 * Lossy on populated data (documented in contracts/data.md) but never errors
 * on valid SQL. Returns the reverted name, or null when nothing is applied.
 */
export async function migrateDown(client: Client, dir: string): Promise<string | null> {
  const names = await appliedNames(client);
  const last = names.at(-1);
  if (!last) return null;
  const downPath = path.join(dir, 'down', last);
  const sqlText = await import('node:fs').then((fs) => fs.readFileSync(downPath, 'utf8'));
  await runSql(client, sqlText);
  await client.execute({ sql: `DELETE FROM ${JOURNAL_TABLE} WHERE name = ?`, args: [last] });
  return last;
}

/** Schema fingerprint: sorted CREATE statements for app tables/indexes. */
export async function schemaFingerprint(client: Client): Promise<string> {
  const res = await client.execute(
    "SELECT name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' " +
      `AND name != '${JOURNAL_TABLE}' AND sql IS NOT NULL ORDER BY name`,
  );
  return res.rows.map((r) => `${r.name}:${r.sql}`).join('\n');
}
