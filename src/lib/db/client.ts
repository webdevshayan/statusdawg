/**
 * Database client factory. Uses @libsql/client per the libsql dialect:
 * `file:` URLs for local dev/tests (orchestrator decision 3), remote Turso
 * URLs with DATABASE_AUTH_TOKEN in production.
 */
import { createClient, type Client } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { getEnv } from '../env.ts';
import * as schema from './schema.ts';

export type Db = ReturnType<typeof drizzle>;

/** Build a libsql client from an explicit URL + optional auth token. */
export function createLibsqlClient(url: string, authToken?: string): Client {
  const client = createClient({ url, authToken });
  // SQLite defaults foreign_keys OFF per connection; the schema relies on
  // ON DELETE CASCADE (contracts/data.md).
  void client.execute('PRAGMA foreign_keys = ON;');
  return client;
}

/** Production/dev singleton: libsql client + drizzle wrapper from validated env. */
export function createDb(url?: string, authToken?: string): Db {
  const env = getEnv();
  const client = createLibsqlClient(url ?? env.DATABASE_URL, authToken ?? env.DATABASE_AUTH_TOKEN);
  return drizzle(client, { schema });
}

let singleton: Db | null = null;

/** Lazily-created shared Db instance for route handlers. */
export function getDb(): Db {
  singleton ??= createDb();
  return singleton;
}
