/**
 * Subscriber + verify + public snapshot gates (M5/M6, security.md §3,
 * contracts/api.md): subscribe rate limit, no-enumeration response, verify
 * token single-use + 24h expiry (injectable clock), dispatch filters
 * unverified, snapshot shape + 404 envelope.
 */
import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { POST as subscribeRoute } from '../../src/app/status/[slug]/subscribe/route';
import { GET as snapshotRoute } from '../../src/app/status/[slug]/api/route';
import { createOrUpdateSubscriber, verifySubscriberToken } from '../../src/lib/subscribe/service';
import { dispatchIncidentAlerts } from '../../src/lib/alerts/dispatch';
import { getDb } from '../../src/lib/db/client';

/** The env-backed singleton, typed for direct seeding helpers. */
const envDb = () => getDb() as unknown as TestDb;
import { alerts, incidents, pages, subscribers } from '../../src/lib/db/schema';
import { eq } from 'drizzle-orm';
import { newId } from '../../src/lib/ids';
import { publicRequest, resetTables, seedUser, seedPageAndComponent, type TestDb } from '../helpers';
import { PendingProvider, type AlertProvider, type AlertMessage } from '../../src/lib/alerts/provider';

function ctx(slug: string): { params: Promise<{ slug: string }> } {
  return { params: Promise.resolve({ slug }) };
}

const NOW = 1_780_000_000_000;
const HOUR = 60 * 60 * 1000;

let counter = 0;
async function seedPage(slugSuffix: string): Promise<{ pageId: string; slug: string }> {
  const db = envDb();
  const uid = await seedUser(db, `sub-${++counter}-${Date.now()}@test.dev`);
  const slug = `pub-${counter}-${slugSuffix}`;
  const { pageId } = await seedPageAndComponent(db, uid, slug, 'API', 'http://pub.example/');
  return { pageId, slug };
}

async function slugOf(pageId: string): Promise<string> {
  const rows = await getDb().select({ slug: pages.slug }).from(pages).where(eq(pages.id, pageId));
  return rows[0]!.slug;
}

function stubProvider(result: 'sent' | 'pending'): AlertProvider & { messages: AlertMessage[] } {
  const provider: AlertProvider & { messages: AlertMessage[] } = {
    name: 'stub',
    messages: [],
    async send(message: AlertMessage) {
      provider.messages.push(message);
      return result;
    },
  };
  return provider;
}

beforeEach(async () => {
  await resetTables(getDb().$client);
});

afterAll(async () => {
  getDb().$client.close();
});

describe('subscribe endpoint (contracts/api.md)', () => {
  it('answers {status:"ok"} for new, duplicate, and unknown slugs (no enumeration)', async () => {
    const { slug } = await seedPage('enum');
    for (const [targetSlug, email] of [
      [slug, 'first@example.com'],
      [slug, 'first@example.com'], // duplicate
      ['no-such-page-here', 'someone@example.com'], // unknown slug
    ] as Array<[string, string]>) {
      const res = await subscribeRoute(publicRequest('POST', `http://x/status/${targetSlug}/subscribe`, { email }), ctx(targetSlug));
      expect(res.status).toBe(200);
      expect((await res.json()) as { status: string }).toEqual({ status: 'ok' });
    }
  });

  it('6th subscribe from one IP within the hour -> 429 envelope', async () => {
    const { slug } = await seedPage('ratelimit');
    for (let i = 0; i < 5; i += 1) {
      const res = await subscribeRoute(publicRequest('POST', `http://x/status/${slug}/subscribe`, { email: `u${i}@example.com` }, '203.0.113.9'), ctx(slug));
      expect(res.status).toBe(200);
    }
    const sixth = await subscribeRoute(publicRequest('POST', `http://x/status/${slug}/subscribe`, { email: 'u6@example.com' }, '203.0.113.9'), ctx(slug));
    expect(sixth.status).toBe(429);
    expect(((await sixth.json()) as { error: { code: string } }).error.code).toBe('rate_limited');
    // Different slug (different bucket key) still allowed from the same IP.
    const other = await seedPage('other');
    const ok = await subscribeRoute(publicRequest('POST', `http://x/status/${other.slug}/subscribe`, { email: 'u6@example.com' }, '203.0.113.9'), ctx(other.slug));
    expect(ok.status).toBe(200);
  });

  it('malformed email -> 422 envelope', async () => {
    const { slug } = await seedPage('bademail');
    const res = await subscribeRoute(publicRequest('POST', `http://x/status/${slug}/subscribe`, { email: 'not-an-email' }), ctx(slug));
    expect(res.status).toBe(422);
  });
});

describe('verification tokens (security.md §3)', () => {
  it('valid token sets verified_at exactly once; reuse fails; verified_at stays set', async () => {
    const { pageId } = await seedPage('verify');
    const slug = await slugOf(pageId);
    const email = 'verify@example.com';
    const first = await createOrUpdateSubscriber(getDb(), slug, email, NOW);
    expect(first.verifyUrl).toMatch(/^\/api\/verify\?token=[0-9a-f]{64}$/);

    const result = await verifySubscriberToken(getDb(), (first.verifyUrl ?? '').split('=')[1] ?? '', NOW + 1000);
    expect(result).toEqual({ ok: true, reason: 'success' });

    const rows = await getDb().select().from(subscribers);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.verifiedAt).toBe(NOW + 1000);

    // Reuse: token was nulled on success -> fails, verified_at untouched.
    const reuse = await verifySubscriberToken(getDb(), (first.verifyUrl ?? '').split('=')[1] ?? '', NOW + 2000);
    expect(reuse).toEqual({ ok: false, reason: 'invalid' });
    const after = await getDb().select().from(subscribers);
    expect(after[0]!.verifiedAt).toBe(NOW + 1000);
  });

  it('expired token (injected clock past 24h) fails with neutral invalid outcome', async () => {
    const { pageId } = await seedPage('expired');
    const slug = await slugOf(pageId);
    const { verifyUrl } = await createOrUpdateSubscriber(getDb(), slug, 'expired@example.com', NOW);
    const expired = await verifySubscriberToken(getDb(), (verifyUrl ?? '').split('=')[1] ?? '', NOW + 24 * HOUR + 1);
    expect(expired).toEqual({ ok: false, reason: 'expired' });
    const rows = await getDb().select().from(subscribers);
    expect(rows[0]!.verifiedAt).toBeNull();
  });

  it('re-subscribing refreshes token + expiry only (verified_at preserved)', async () => {
    const { pageId } = await seedPage('resub');
    const slug = await slugOf(pageId);
    const email = 'resub@example.com';
    const first = await createOrUpdateSubscriber(getDb(), slug, email, NOW);
    await verifySubscriberToken(getDb(), (first.verifyUrl ?? '').split('=')[1] ?? '', NOW + 1000);
    const before = (await getDb().select().from(subscribers))[0]!;

    const second = await createOrUpdateSubscriber(getDb(), slug, email, NOW + 2 * HOUR);
    expect(second.verifyUrl).not.toBe(first.verifyUrl);
    const after = (await getDb().select().from(subscribers))[0]!;
    expect(after.verifiedAt).toBe(before.verifiedAt); // preserved
    expect(after.verifyExpiresAt).toBe(NOW + 2 * HOUR + 24 * HOUR);
    expect(after.verifyToken).not.toBe(before.verifyToken);
  });
});

describe('alert dispatch filtering (security.md §3 + ADR-004)', () => {
  it('dispatch alerts only VERIFIED subscribers; pending provider leaves alerted_at null', async () => {
    const { pageId } = await seedPage('dispatch');
    const slug = await slugOf(pageId);
    const verified = await createOrUpdateSubscriber(getDb(), slug, 'verified@example.com', NOW);
    await verifySubscriberToken(getDb(), (verified.verifyUrl ?? '').split('=')[1] ?? '', NOW + 1000);
    await createOrUpdateSubscriber(getDb(), slug, 'unverified@example.com', NOW); // stays unverified

    const incidentId = newId(NOW);
    await getDb().insert(incidents).values({
      id: incidentId, componentId: (await getDb().select().from((await import('../../src/lib/db/schema')).components))[0]!.id, startedAt: NOW, resolvedAt: null, summaryMd: null, createdAt: NOW,
    });

    const provider = stubProvider('pending');
    const outcome = await dispatchIncidentAlerts(getDb(), incidentId, 'open', provider, NOW + 2000);
    expect(outcome.alertsPending).toBe(1); // only the verified subscriber
    const rows = await getDb().select().from(alerts);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.status).toBe('pending');
    expect(rows[0]!.alertedAt).toBeNull(); // ADR-004 delivery pending
    expect(provider.messages).toHaveLength(1);
    expect(provider.messages[0]!.to).toBe('verified@example.com');
  });

  it('stub provider marks rows sent with alerted_at set (M6 gate)', async () => {
    const { pageId } = await seedPage('sent');
    const slug = await slugOf(pageId);
    const verified = await createOrUpdateSubscriber(getDb(), slug, 'sent@example.com', NOW);
    await verifySubscriberToken(getDb(), (verified.verifyUrl ?? '').split('=')[1] ?? '', NOW + 1000);
    const comps = await getDb().select().from((await import('../../src/lib/db/schema')).components);
    const incidentId = newId(NOW);
    await getDb().insert(incidents).values({
      id: incidentId, componentId: comps[0]!.id, startedAt: NOW, resolvedAt: null, summaryMd: null, createdAt: NOW,
    });
    const provider = stubProvider('sent');
    const outcome = await dispatchIncidentAlerts(getDb(), incidentId, 'open', provider, NOW + 2000);
    expect(outcome.alertsPending).toBe(0);
    const rows = await getDb().select().from(alerts);
    expect(rows[0]!.status).toBe('sent');
    expect(rows[0]!.alertedAt).toBe(NOW + 2000);
  });

  it('re-dispatch is idempotent per (incident, subscriber, event)', async () => {
    const { pageId } = await seedPage('idem');
    const slug = await slugOf(pageId);
    const verified = await createOrUpdateSubscriber(getDb(), slug, 'idem@example.com', NOW);
    await verifySubscriberToken(getDb(), (verified.verifyUrl ?? '').split('=')[1] ?? '', NOW + 1000);
    const comps = await getDb().select().from((await import('../../src/lib/db/schema')).components);
    const incidentId = newId(NOW);
    await getDb().insert(incidents).values({
      id: incidentId, componentId: comps[0]!.id, startedAt: NOW, resolvedAt: null, summaryMd: null, createdAt: NOW,
    });
    const provider = new PendingProvider();
    await dispatchIncidentAlerts(getDb(), incidentId, 'open', provider, NOW + 1000);
    const outcome = await dispatchIncidentAlerts(getDb(), incidentId, 'open', provider, NOW + 2000);
    expect(outcome.alertsPending).toBe(0); // no second row
    const rows = await getDb().select().from(alerts);
    expect(rows).toHaveLength(1);
  });
});

describe('public JSON snapshot (M5, contracts/api.md)', () => {
  it('returns the documented shape for a known slug', async () => {
    const { pageId } = await seedPage('snapshot');
    const slug = await slugOf(pageId);
    const res = await snapshotRoute(publicRequest('GET', `http://x/status/${slug}/api`), ctx(slug));
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('s-maxage=30, stale-while-revalidate=60');
    const body = (await res.json()) as {
      slug: string; page_name?: string; pageName?: string; overall: string;
      components: Array<{ name: string; status: string | null; uptime_30d: number | null; open_incident_since: number | null; last_checked_at: number | null }>;
      incidents: unknown[]; generated_at: number;
    };
    expect(body.slug).toBe(slug);
    expect(['up', 'down']).toContain(body.overall);
    expect(body.components[0]!.name).toBe('API');
    expect(body.components[0]!.status).toBeNull(); // never checked
    expect(body.components[0]!.uptime_30d).toBeNull();
    expect(body.components[0]!.open_incident_since).toBeNull();
    expect(Array.isArray(body.incidents)).toBe(true);
    expect(typeof body.generated_at).toBe('number');
  });

  it('unknown slug -> 404 standard envelope', async () => {
    const res = await snapshotRoute(publicRequest('GET', 'http://x/status/unknown-slug/api'), ctx('unknown-slug'));
    expect(res.status).toBe(404);
    const body = (await res.json()) as { error: { code: string; message: string; request_id: string } };
    expect(body.error.code).toBe('not_found');
    expect(body.error.request_id).toMatch(/^req_/);
  });
});
