/**
 * QA HIGH-SEO gates: per-page metadata for public status pages (title from
 * the page name, canonical URL, Open Graph), noindex on unknown slugs, and
 * canonical/OG presence on the landing page.
 *
 * Seeding goes into the per-file setup DB because page.tsx resolves its
 * database through getDb() (env-backed singleton), like production.
 */
import { describe, it, expect } from 'vitest';
import { createClient } from '@libsql/client';
import { generateMetadata } from '../../src/app/status/[slug]/page';
import { metadata as landingMetadata } from '../../src/app/page';
import { siteUrl } from '../../src/lib/site';
import { newId } from '../../src/lib/ids';
import { dbPath } from '../setup';

async function seedPage(slug: string): Promise<void> {
  const client = createClient({ url: `file:${dbPath}` });
  try {
    const userId = newId();
    await client.execute({
      sql: 'INSERT INTO users (id, email, password_hash, created_at) VALUES (?, ?, ?, ?)',
      args: [userId, `${slug}@meta.test`, 'scrypt$seed$seed', Date.now()],
    });
    await client.execute({
      sql: 'INSERT INTO pages (id, user_id, name, slug, created_at) VALUES (?, ?, ?, ?, ?)',
      args: [newId(), userId, `Acme ${slug}`, slug, Date.now()],
    });
  } finally {
    client.close();
  }
}

describe('status page generateMetadata', () => {
  it('builds title, description, canonical and Open Graph from the page name', async () => {
    await seedPage('meta-acme');
    const meta = await generateMetadata({ params: Promise.resolve({ slug: 'meta-acme' }) });

    expect(meta.title).toBe('Acme meta-acme — Status — StatusDawg');
    expect(typeof meta.description).toBe('string');
    expect(meta.description).toContain('Acme meta-acme');
    expect(meta.alternates?.canonical).toBe(`${siteUrl()}/status/meta-acme`);
    expect(meta.openGraph?.title).toBe('Acme meta-acme — Status — StatusDawg');
    expect(meta.openGraph?.url).toBe(`${siteUrl()}/status/meta-acme`);
    expect(meta.openGraph?.siteName).toBe('StatusDawg');
    expect((meta.openGraph as { type?: string }).type).toBe('website');
  });

  it('marks unknown slugs noindex so 404s stay out of search indexes', async () => {
    const meta = await generateMetadata({ params: Promise.resolve({ slug: 'does-not-exist' }) });
    expect(meta.title).toContain('not found');
    expect(meta.robots).toEqual({ index: false, follow: false });
  });
});

describe('landing page metadata', () => {
  it('has a canonical URL and Open Graph tags rooted at the site URL', () => {
    expect(landingMetadata.alternates?.canonical).toBe(`${siteUrl()}/`);
    expect(landingMetadata.openGraph?.url).toBe(`${siteUrl()}/`);
    expect(landingMetadata.openGraph?.title).toContain('StatusDawg');
    expect((landingMetadata.openGraph as { type?: string }).type).toBe('website');
  });
});
