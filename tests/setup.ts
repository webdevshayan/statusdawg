/**
 * Vitest setup: loads a gitignored .env when present (so the gated
 * real-LLM test gets OPENROUTER_API_KEY), then configures the required
 * environment with a per-test-file file: SQLite database. Runs BEFORE test
 * file module evaluation, so env validation sees these values.
 */
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

function loadDotEnv(): void {
  const envPath = fileURLToPath(new URL('../.env', import.meta.url));
  if (!existsSync(envPath)) return;
  for (const line of readFileSync(envPath, 'utf8').split('\n')) {
    const match = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!match) continue;
    const [, key, rawValue] = match as [string, string, string];
    const value = rawValue.replace(/^["']|["']$/g, '');
    if (process.env[key] === undefined && value !== '') process.env[key] = value;
  }
}

loadDotEnv();

const tmpDir = '/tmp/statusdawg-tests';
mkdirSync(tmpDir, { recursive: true });
const dbPath = path.join(tmpDir, `test-${process.pid}-${randomBytes(4).toString('hex')}.db`);

Object.assign(process.env, {
  NODE_ENV: 'test',
  DATABASE_URL: `file:${dbPath}`,
  AUTH_SECRET: process.env.AUTH_SECRET ?? 'x'.repeat(64),
  CRON_SECRET: process.env.CRON_SECRET ?? 'cron-secret-test-0123456789',
});

// Apply migrations to the env-backed DB so route handlers (which resolve
// the DB from DATABASE_URL) see the full schema. Idempotent via journal.
const { createClient } = await import('@libsql/client');
const { migrateUp } = await import('../src/lib/db/migrate');
{
  const client = createClient({ url: process.env.DATABASE_URL ?? 'file:/tmp/statusdawg-tests/setup-fallback.db' });
  await client.execute('PRAGMA foreign_keys = ON;');
  await migrateUp(client, path.resolve(process.cwd(), 'drizzle'));
  client.close();
}

export { dbPath };
