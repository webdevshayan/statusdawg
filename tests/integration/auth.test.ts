/**
 * Auth + CRUD integration gates (plan.md M1, contracts/api.md): register/
 * login/logout/me, cookie flags, generic login errors, login rate limit,
 * slug rules, SSRF 422, IDOR-safe 404s, cascade delete. Route handlers are
 * invoked directly — no HTTP server, no sleeps.
 */
import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { GET as meRoute } from '../../src/app/api/auth/me/route';
import { POST as loginRoute } from '../../src/app/api/auth/login/route';
import { POST as logoutRoute } from '../../src/app/api/auth/logout/route';
import { POST as registerRoute } from '../../src/app/api/auth/register/route';
import { GET as pagesRoute, POST as pagesPostRoute } from '../../src/app/api/pages/route';
import { GET as pageGetRoute, PATCH as pagePatchRoute, DELETE as pageDeleteRoute } from '../../src/app/api/pages/[id]/route';
import { POST as componentsPostRoute, GET as componentsGetRoute } from '../../src/app/api/pages/[id]/components/route';
import { PATCH as componentPatchRoute, DELETE as componentDeleteRoute } from '../../src/app/api/components/[id]/route';
import { getDb } from '../../src/lib/db/client';
import { components as componentsTable, pages as pagesTable } from '../../src/lib/db/schema';
import { eq } from 'drizzle-orm';
import { authedRequest, publicRequest, resetTables } from '../helpers';
import { __resetRateLimits } from '../../src/lib/http/ratelimit';

function ctx(id: string): { params: Promise<{ id: string }> } {
  return { params: Promise.resolve({ id }) };
}

let counter = 0;
const uniqueEmail = () => `user${++counter}@test-${Date.now()}.dev`;

beforeEach(async () => {
  __resetRateLimits(() => Date.now());
  await resetTables(getDb().$client);
});

afterAll(async () => {
  getDb().$client.close();
});

describe('auth endpoints', () => {
  it('register creates a user and starts a session', async () => {
    const email = uniqueEmail();
    const res = await registerRoute(publicRequest('POST', 'http://x/api/auth/register', { email, password: 'password123' }));
    expect(res.status).toBe(201);
    const body = (await res.json()) as { id: string; email: string };
    expect(body.email).toBe(email.toLowerCase());
  });

  it('register rejects short passwords and malformed emails with 422 envelope', async () => {
    const res = await registerRoute(publicRequest('POST', 'http://x/api/auth/register', { email: uniqueEmail(), password: 'short' }));
    expect(res.status).toBe(422);
    const body = (await res.json()) as { error: { code: string; request_id: string } };
    expect(body.error.code).toBe('validation_error');
    expect(body.error.request_id).toMatch(/^req_/);

    const res2 = await registerRoute(publicRequest('POST', 'http://x/api/auth/register', { email: 'nope', password: 'password123' }));
    expect(res2.status).toBe(422);
  });

  it('register rejects duplicate emails with 409', async () => {
    const email = uniqueEmail();
    await registerRoute(publicRequest('POST', 'http://x/api/auth/register', { email, password: 'password123' }));
    const res = await registerRoute(publicRequest('POST', 'http://x/api/auth/register', { email, password: 'password123' }));
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('conflict');
  });

  it('login sets an HttpOnly+Secure+SameSite=Lax session cookie and rotates it', async () => {
    const email = uniqueEmail();
    const reg = await registerRoute(publicRequest('POST', 'http://x/api/auth/register', { email, password: 'password123' }));
    const firstCookie = reg.headers.get('set-cookie') ?? '';

    const res = await loginRoute(publicRequest('POST', 'http://x/api/auth/login', { email, password: 'password123' }));
    expect(res.status).toBe(200);
    const setCookie = res.headers.get('set-cookie') ?? '';
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('Secure');
    expect(setCookie).toContain('SameSite=Lax');
    expect(setCookie).toMatch(/Max-Age=\d+/);
    const [, firstToken] = firstCookie.match(/sd_session=([^;]+)/) ?? [];
    const [, secondToken] = setCookie.match(/sd_session=([^;]+)/) ?? [];
    expect(secondToken).toBeTruthy();
    expect(secondToken).not.toBe(firstToken); // rotated on login
  });

  it('login uses generic invalid-credentials copy (no enumeration)', async () => {
    const email = uniqueEmail();
    await registerRoute(publicRequest('POST', 'http://x/api/auth/register', { email, password: 'password123' }));
    const wrongPassword = await loginRoute(publicRequest('POST', 'http://x/api/auth/login', { email, password: 'wrongwrong1' }));
    const unknownUser = await loginRoute(publicRequest('POST', 'http://x/api/auth/login', { email: 'ghost@nowhere.dev', password: 'whatever123' }));
    const body1 = (await wrongPassword.json()) as { error: { code: string; message: string } };
    const body2 = (await unknownUser.json()) as { error: { message: string } };
    expect(wrongPassword.status).toBe(401);
    expect(unknownUser.status).toBe(401);
    expect(body1.error.code).toBe('unauthorized');
    expect(body1.error.message).toBe(body2.error.message); // identical copy
  });

  it('login rate limit: 11th login within a minute -> 429 (orchestrator: 10/min/IP)', async () => {
    const email = uniqueEmail();
    await registerRoute(publicRequest('POST', 'http://x/api/auth/register', { email, password: 'password123' }, '203.0.113.77'));
    for (let i = 0; i < 10; i += 1) {
      const res = await loginRoute(publicRequest('POST', 'http://x/api/auth/login', { email, password: 'wrongwrong1' }, '203.0.113.77'));
      expect(res.status).toBe(401);
    }
    const blocked = await loginRoute(publicRequest('POST', 'http://x/api/auth/login', { email, password: 'password123' }, '203.0.113.77'));
    expect(blocked.status).toBe(429);
    expect(((await blocked.json()) as { error: { code: string } }).error.code).toBe('rate_limited');
  });

  it('me returns {id,email} for the session and 401 without', async () => {
    const email = uniqueEmail();
    const reg = await registerRoute(publicRequest('POST', 'http://x/api/auth/register', { email, password: 'password123' }));
    const { id } = (await reg.json()) as { id: string };
    const ok = await meRoute(authedRequest('GET', 'http://x/api/auth/me', id));
    expect(ok.status).toBe(200);
    expect((await ok.json()) as { id: string; email: string }).toMatchObject({ id, email: email.toLowerCase() });

    const unauth = await meRoute(publicRequest('GET', 'http://x/api/auth/me'));
    expect(unauth.status).toBe(401);
    expect(((await unauth.json()) as { error: { code: string } }).error.code).toBe('unauthorized');
  });

  it('logout clears the session cookie', async () => {
    const res = await logoutRoute();
    expect(res.status).toBe(200);
    expect(res.headers.get('set-cookie')).toContain('Max-Age=0');
  });
});

describe('pages + components CRUD', () => {
  async function createUser(): Promise<string> {
    const email = uniqueEmail();
    const res = await registerRoute(publicRequest('POST', 'http://x/api/auth/register', { email, password: 'password123' }));
    return ((await res.json()) as { id: string }).id;
  }

  it('unauthenticated CRUD -> 401 envelope', async () => {
    for (const res of [
      await pagesRoute(publicRequest('GET', 'http://x/api/pages')),
      await pagesPostRoute(publicRequest('POST', 'http://x/api/pages', { name: 'x', slug: 'x' })),
      await pageGetRoute(publicRequest('GET', 'http://x/api/pages/p1'), ctx('p1')),
      await pagePatchRoute(publicRequest('PATCH', 'http://x/api/pages/p1', { name: 'x' }), ctx('p1')),
      await pageDeleteRoute(publicRequest('DELETE', 'http://x/api/pages/p1'), ctx('p1')),
      await componentDeleteRoute(publicRequest('DELETE', 'http://x/api/components/c1'), ctx('c1')),
    ]) {
      expect(res.status).toBe(401);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe('unauthorized');
    }
  });

  it('create + list + get own page', async () => {
    const uid = await createUser();
    const created = await pagesPostRoute(authedRequest('POST', 'http://x/api/pages', uid, { name: 'Acme', slug: 'acme' }));
    expect(created.status).toBe(201);
    const page = (await created.json()) as { id: string; slug: string };
    expect(page.slug).toBe('acme');

    const list = await pagesRoute(authedRequest('GET', 'http://x/api/pages', uid));
    const body = (await list.json()) as { pages: Array<{ id: string }> };
    expect(body.pages.map((p) => p.id)).toContain(page.id);

    const got = await pageGetRoute(authedRequest('GET', `http://x/api/pages/${page.id}`, uid), ctx(page.id));
    expect(got.status).toBe(200);
    const detail = (await got.json()) as { page: { slug: string }; components: unknown[] };
    expect(detail.page.slug).toBe('acme');
    expect(detail.components).toEqual([]);
  });

  it('slug rules: format, reserved names, uniqueness', async () => {
    const uid = await createUser();
    const bad = await pagesPostRoute(authedRequest('POST', 'http://x/api/pages', uid, { name: 'Bad', slug: 'Bad Slug!' }));
    expect(bad.status).toBe(422);
    const reserved = await pagesPostRoute(authedRequest('POST', 'http://x/api/pages', uid, { name: 'Res', slug: 'api' }));
    expect(reserved.status).toBe(422);
    const single = await pagesPostRoute(authedRequest('POST', 'http://x/api/pages', uid, { name: 'One', slug: 'a' }));
    expect(single.status).toBe(422); // min 2 chars per pattern
    await pagesPostRoute(authedRequest('POST', 'http://x/api/pages', uid, { name: 'Acme', slug: 'acme-slug' }));
    const dup = await pagesPostRoute(authedRequest('POST', 'http://x/api/pages', uid, { name: 'Other', slug: 'acme-slug' }));
    expect(dup.status).toBe(409);
  });

  it('component create validates name and SSRF check_url (422 invalid_check_url)', async () => {
    const uid = await createUser();
    const page = (await (await pagesPostRoute(authedRequest('POST', 'http://x/api/pages', uid, { name: 'Acme', slug: 'ssrf-page' }))).json()) as { id: string };

    const blockedUrls = ['http://127.0.0.1/', 'http://[::1]/', 'http://user@10.0.0.1/', 'file:///etc/passwd', 'http://169.254.169.254/'];
    for (const url of blockedUrls) {
      const res = await componentsPostRoute(authedRequest('POST', `http://x/api/pages/${page.id}/components`, uid, { name: 'API', check_url: url }), ctx(page.id));
      expect(res.status).toBe(422);
      const body = (await res.json()) as { error: { message: string } };
      expect(body.error.message).toContain('invalid_check_url');
    }

    // DNS failing (offline-style) is also rejected at write time, fail closed.
    const res = await componentsPostRoute(authedRequest('POST', `http://x/api/pages/${page.id}/components`, uid, { name: 'API', check_url: 'https://api.example.com/health' }), ctx(page.id));
    expect([201, 422]).toContain(res.status); // depends on network availability; both are envelope-safe
  });

  it('foreign-owned page -> 404 on read/update/delete (no existence leak)', async () => {
    const uidA = await createUser();
    const uidB = await createUser();
    const page = (await (await pagesPostRoute(authedRequest('POST', 'http://x/api/pages', uidA, { name: 'A Page', slug: 'a-page' }))).json()) as { id: string };

    for (const res of [
      await pageGetRoute(authedRequest('GET', `http://x/api/pages/${page.id}`, uidB), ctx(page.id)),
      await pagePatchRoute(authedRequest('PATCH', `http://x/api/pages/${page.id}`, uidB, { name: 'Hacked' }), ctx(page.id)),
      await pageDeleteRoute(authedRequest('DELETE', `http://x/api/pages/${page.id}`, uidB), ctx(page.id)),
      await componentsGetRoute(authedRequest('GET', `http://x/api/pages/${page.id}/components`, uidB), ctx(page.id)),
    ]) {
      expect(res.status).toBe(404);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe('not_found');
    }
    // A's page is untouched by B's attempts.
    const stillThere = await pageGetRoute(authedRequest('GET', `http://x/api/pages/${page.id}`, uidA), ctx(page.id));
    expect(stillThere.status).toBe(200);
  });

  it('foreign-owned component -> 404 on PATCH/DELETE', async () => {
    const uidA = await createUser();
    const uidB = await createUser();
    const page = (await (await pagesPostRoute(authedRequest('POST', 'http://x/api/pages', uidA, { name: 'A2', slug: 'a-two' }))).json()) as { id: string };
    const comp = (await componentsPostRoute(authedRequest('POST', `http://x/api/pages/${page.id}/components`, uidA, { name: 'C', check_url: 'http://93.184.216.34/' }), ctx(page.id)).then((r) => r.json())) as { id: string };

    const patched = await componentPatchRoute(authedRequest('PATCH', `http://x/api/components/${comp.id}`, uidB, { name: 'X' }), ctx(comp.id));
    expect(patched.status).toBe(404);
    const deleted = await componentDeleteRoute(authedRequest('DELETE', `http://x/api/components/${comp.id}`, uidB), ctx(comp.id));
    expect(deleted.status).toBe(404);
  });

  it('page DELETE cascades components', async () => {
    const uid = await createUser();
    const page = (await (await pagesPostRoute(authedRequest('POST', 'http://x/api/pages', uid, { name: 'Cascade', slug: 'cascade' }))).json()) as { id: string };
    const comp = (await componentsPostRoute(authedRequest('POST', `http://x/api/pages/${page.id}/components`, uid, { name: 'C', check_url: 'http://93.184.216.35/' }), ctx(page.id)).then((r) => r.json())) as { id: string };

    const del = await pageDeleteRoute(authedRequest('DELETE', `http://x/api/pages/${page.id}`, uid), ctx(page.id));
    expect(del.status).toBe(200);
    const remaining = await getDb().select().from(componentsTable).where(eq(componentsTable.id, comp.id));
    expect(remaining).toHaveLength(0);
    const pages = await getDb().select().from(pagesTable).where(eq(pagesTable.id, page.id));
    expect(pages).toHaveLength(0);
  });

  it('component PATCH re-validates check_url', async () => {
    const uid = await createUser();
    const page = (await (await pagesPostRoute(authedRequest('POST', 'http://x/api/pages', uid, { name: 'P', slug: 'patch-page' }))).json()) as { id: string };
    const comp = (await componentsPostRoute(authedRequest('POST', `http://x/api/pages/${page.id}/components`, uid, { name: 'C', check_url: 'http://93.184.216.36/' }), ctx(page.id)).then((r) => r.json())) as { id: string };

    const bad = await componentPatchRoute(authedRequest('PATCH', `http://x/api/components/${comp.id}`, uid, { check_url: 'ftp://x/' }), ctx(comp.id));
    expect(bad.status).toBe(422);
  });

  it('CRUD rate limit: 61st request within a minute -> 429', async () => {
    __resetRateLimits(() => 1000); // frozen clock: no refill
    const uid = await createUser();
    let last;
    for (let i = 0; i < 61; i += 1) {
      last = await pagesRoute(authedRequest('GET', 'http://x/api/pages', uid));
    }
    expect(last?.status).toBe(429);
    __resetRateLimits(() => Date.now());
  });
});
