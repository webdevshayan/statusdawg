/**
 * Shared integration test helpers: isolated file: DB with migrations
 * applied, authenticated request builders, and seeding utilities.
 * No test ever hits the real network — the check transport is injected.
 */
import { createClient, type Client } from '@libsql/client';
import { drizzle, type LibSQLDatabase } from 'drizzle-orm/libsql';
import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import * as schema from '../src/lib/db/schema';
import { migrateUp } from '../src/lib/db/migrate';
import { createSessionToken } from '../src/lib/auth/session';
import { hashPassword } from '../src/lib/auth/password';
import { newId } from '../src/lib/ids';

export type TestDb = LibSQLDatabase<typeof schema> & { $client: Client };

const TMP_DIR = '/tmp/statusdawg-tests';
mkdirSync(TMP_DIR, { recursive: true });

/** Create a fresh file: SQLite DB with all migrations applied. */
export async function createTestDb(): Promise<{ db: TestDb; client: Client; file: string }> {
  const file = path.join(TMP_DIR, `it-${Date.now()}-${randomBytes(4).toString('hex')}.db`);
  const client = createClient({ url: `file:${file}` });
  await client.execute('PRAGMA foreign_keys = ON;');
  await migrateUp(client, path.resolve(process.cwd(), 'drizzle'));
  return { db: drizzle(client, { schema }) as TestDb, client, file };
}

/** Wipe all app tables (FK-safe order) between tests. */
export async function resetTables(client: Client): Promise<void> {
  await client.batch(
    [
      'DELETE FROM alerts', 'DELETE FROM subscribers', 'DELETE FROM incidents',
      'DELETE FROM checks', 'DELETE FROM components', 'DELETE FROM pages', 'DELETE FROM users',
    ],
    'write',
  );
}

/** Build an authenticated Request against a route handler. */
export function authedRequest(
  method: string,
  url: string,
  uid: string,
  body?: Record<string, unknown>,
): Request {
  const headers: Record<string, string> = {
    cookie: `sd_session=${createSessionFor(uid)}`,
    'x-forwarded-for': '203.0.113.50',
  };
  if (body !== undefined) headers['content-type'] = 'application/json';
  return new Request(url, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

/** HMAC session token for a uid (mirrors src/lib/auth/session). */
export function createSessionFor(uid: string): string {
  return createSessionToken(uid, process.env.AUTH_SECRET ?? '');
}

/** Seed a user directly and return its id. */
export async function seedUser(db: TestDb, email: string): Promise<string> {
  const id = newId();
  await db.insert(schema.users).values({ id, email, passwordHash: await hashPassword('password123'), createdAt: Date.now() });
  return id;
}

/** Seed a page + component directly; returns their ids. */
export async function seedPageAndComponent(
  db: TestDb,
  userId: string,
  slug: string,
  componentName: string,
  checkUrl: string,
): Promise<{ pageId: string; componentId: string }> {
  const pageId = newId();
  const componentId = newId();
  await db.insert(schema.pages).values({ id: pageId, userId, name: `Page ${slug}`, slug, createdAt: Date.now() });
  await db.insert(schema.components).values({
    id: componentId, pageId, name: componentName, checkUrl, lastStatus: null, lastCheckedAt: null, createdAt: Date.now(),
  });
  return { pageId, componentId };
}

/** Build a Route-style request without auth cookies (for public routes). */
export function publicRequest(method: string, url: string, body?: Record<string, unknown>, ip = '198.51.100.7'): Request {
  const headers: Record<string, string> = { 'x-forwarded-for': ip };
  if (body !== undefined) {
    headers['content-type'] = 'application/json';
    return new Request(url, { method, headers, body: JSON.stringify(body) });
  }
  return new Request(url, { method, headers });
}
