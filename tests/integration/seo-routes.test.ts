/**
 * QA HIGH-SEO gates: robots.txt excludes the app shell and APIs; sitemap.xml
 * lists the landing page plus every public status page slug and DEGRADES to
 * landing-only (never throws) when the DB is unreachable.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { createClient, type Client } from '@libsql/client';
import robots from '../../src/app/robots';
import sitemap from '../../src/app/sitemap';
import { siteUrl, DEFAULT_SITE_URL } from '../../src/lib/site';
import { resetEnvCache } from '../../src/lib/env';
import { newId } from '../../src/lib/ids';
import { dbPath } from '../setup';

const REAL_DB_URL = `file:${dbPath}`;

/** Seed a page (with its owning user) straight into the per-file setup DB. */
async function seedPage(client: Client, slug: string): Promise<void> {
  const userId = newId();
  await client.execute({
    sql: 'INSERT INTO users (id, email, password_hash, created_at) VALUES (?, ?, ?, ?)',
    args: [userId, `${slug}@seo.test`, 'scrypt$seed$seed', Date.now()],
  });
  await client.execute({
    sql: 'INSERT INTO pages (id, user_id, name, slug, created_at) VALUES (?, ?, ?, ?, ?)',
    args: [newId(), userId, `SEO ${slug}`, slug, Date.now()],
  });
}

let client: Client | undefined;
afterEach(() => {
  client?.close();
  client = undefined;
  // Leave the env pointing at this file's DB for later tests in the file.
  process.env.DATABASE_URL = REAL_DB_URL;
  process.env.NEXT_PUBLIC_SITE_URL = '';
  delete process.env.NEXT_PUBLIC_SITE_URL;
  resetEnvCache();
});

describe('robots.txt', () => {
  it('allows everything and disallows dashboard, api, login, register', () => {
    const rules = robots();
    expect(rules.rules).toEqual({
      userAgent: '*',
      allow: '/',
      disallow: ['/dashboard', '/api', '/login', '/register'],
    });
  });

  it('points at the canonical sitemap URL', () => {
    expect(robots().sitemap).toBe(`${siteUrl()}/sitemap.xml`);
  });
});

describe('sitemap.xml', () => {
  it('degrades to a landing-only sitemap when the DB is unreachable', async () => {
    // Run BEFORE any successful getDb() in this file, so no singleton exists.
    process.env.DATABASE_URL = 'unsupported://not-a-db';
    resetEnvCache();
    const entries = await sitemap();
    expect(entries).toHaveLength(1);
    expect(entries[0]!.url).toBe(`${DEFAULT_SITE_URL}/`);
    expect(entries[0]!.priority).toBe(1);
  });

  it('lists the landing page and every public status page slug', async () => {
    process.env.DATABASE_URL = REAL_DB_URL;
    resetEnvCache();
    client = createClient({ url: REAL_DB_URL });
    await seedPage(client, 'seo-alpha');
    await seedPage(client, 'seo-beta');

    const entries = await sitemap();
    const urls = entries.map((e) => e.url);
    expect(urls[0]).toBe(`${siteUrl()}/`);
    expect(urls).toContain(`${siteUrl()}/status/seo-alpha`);
    expect(urls).toContain(`${siteUrl()}/status/seo-beta`);
    for (const entry of entries.slice(1)) {
      expect(entry.changeFrequency).toBe('daily');
      expect(entry.lastModified).toBeInstanceOf(Date);
    }
  });

  it('honours NEXT_PUBLIC_SITE_URL for absolute entry URLs', async () => {
    process.env.DATABASE_URL = REAL_DB_URL;
    process.env.NEXT_PUBLIC_SITE_URL = 'https://status.example-corp.com/';
    resetEnvCache();
    client = createClient({ url: REAL_DB_URL });
    await seedPage(client, 'seo-gamma');

    const entries = await sitemap();
    const urls = entries.map((e) => e.url);
    expect(urls).toContain('https://status.example-corp.com/');
    expect(urls).toContain('https://status.example-corp.com/status/seo-gamma');
  });
});
