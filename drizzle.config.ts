import { defineConfig } from 'drizzle-kit';

/**
 * Authoring config for `drizzle-kit generate`. Runtime migrations use our own
 * reversible runner (scripts/migrate.ts, src/lib/db/migrate.ts) so that
 * up/down/up runs work against a plain file: SQLite URL (orchestrator
 * decision 3) with no Turso credentials.
 */
export default defineConfig({
  dialect: 'sqlite',
  schema: './src/lib/db/schema.ts',
  out: './drizzle',
  dbCredentials: { url: process.env.DATABASE_URL ?? 'file:./local.db' },
});
