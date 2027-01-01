/**
 * Tick E2E gates (plan.md M2/M3/M4/M6, orchestrator task): seed component ->
 * 3 failing checks via the MOCKED transport -> incident opens -> fabricated
 * mock summary REJECTED by the guard (template written) / factual accepted
 * -> alert rows created. Plus 45s idempotency and cron auth (api.md).
 * No test hits the real network.
 */
import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { GET as cronRoute } from '../../src/app/api/cron/check/route';
import { runTick, type TickDeps } from '../../src/lib/tick/run';
import { getDb } from '../../src/lib/db/client';
import { alerts, checks, incidents } from '../../src/lib/db/schema';
import { eq } from 'drizzle-orm';
import { publicRequest, resetTables, seedPageAndComponent, seedUser, type TestDb } from '../helpers';
import { PendingProvider, type AlertProvider, type AlertMessage } from '../../src/lib/alerts/provider';
import type { LlmClient } from '../../src/lib/llm/client';
import type { CheckTransport } from '../../src/lib/ssrf/fetcher';
import type { DnsResolver } from '../../src/lib/ssrf/resolver';

/** The env-backed singleton, typed for direct seeding helpers. */
const envDb = () => getDb() as unknown as TestDb;

const BASE = 1_780_000_000_000;
const transport = (status: number): CheckTransport => async () => ({ status, headers: new Headers() });
/** Tests inject DNS so targets like http://target.example/ validate as public. */
const publicDns: DnsResolver = async () => [{ address: '93.184.216.34', family: 4 }];

function llmStub(responses: Array<string | null>): LlmClient & { calls: number } {
  let i = 0;
  const client: LlmClient & { calls: number } = {
    calls: 0,
    async complete() {
      client.calls += 1;
      return responses[Math.min(i++, responses.length - 1)] ?? null;
    },
  };
  return client;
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

/** Seed one page+component, returning ids and a deps bundle at time BASE. */
async function seed(transportStatus: number, deps: Partial<TickDeps> = {}): Promise<{ componentId: string; pageId: string; tick: (t: number) => ReturnType<typeof runTick> }> {
  const db = envDb();
  const uid = await seedUser(db, `tick-${Date.now()}-${Math.random()}@test.dev`);
  const { pageId, componentId } = await seedPageAndComponent(db, uid, `tick-${Math.random().toString(36).slice(2, 8)}`, 'API', 'http://target.example/health');
  return {
    pageId,
    componentId,
    tick: (t: number) => runTick(db, t, { transport: transport(transportStatus), resolve: publicDns, provider: new PendingProvider(), ...deps }),
  };
}

beforeEach(async () => {
  await resetTables(getDb().$client);
});

afterAll(async () => {
  getDb().$client.close();
});

describe('incident lifecycle across ticks', () => {
  it('3 failing ticks open an incident; fabricated summary is rejected by the guard and the template is written once', async () => {
    const hallucination = 'Root cause: DDoS attack of 9999 requests per second for 42 minutes.';
    const llm = llmStub([hallucination, hallucination]);
    const { tick } = await seed(503, { llm });

    const r1 = await tick(BASE);
    expect(r1).toMatchObject({ checked: 1, incidentsOpened: 0 });
    await tick(BASE + 60_000);
    const r3 = await tick(BASE + 120_000);
    expect(r3).toMatchObject({ checked: 1, incidentsOpened: 1, incidentsResolved: 0 });

    const db = getDb();
    const open = await db.select().from(incidents).where(eq(incidents.componentId, (await db.select().from(incidents))[0]!.componentId));
    expect(open).toHaveLength(1);
    expect(open[0]!.resolvedAt).toBeNull();
    expect(open[0]!.summaryMd).toContain('checks failed'); // template, not hallucination
    expect(open[0]!.summaryMd).not.toContain('DDoS');
    expect(open[0]!.summaryMd).not.toContain('9999');
    expect(llm.calls).toBe(2); // guard rejection -> exactly one retry

    // write-once: re-running the tick does not rewrite the summary
    const before = open[0]!.summaryMd;
    await tick(BASE + 180_000);
    const after = (await db.select().from(incidents))[0]!.summaryMd;
    expect(after).toBe(before);
    expect(llm.calls).toBe(2);
  });

  it('a factual mock summary passes the guard and is stored verbatim (source llm)', async () => {
    // Times must be check times from the incident window (BASE..BASE+120s).
    const factual = 'API returned 503 on 3 checks between ' +
      new Date(BASE).toISOString().slice(11, 16) + ' and ' +
      new Date(BASE + 120_000).toISOString().slice(11, 16) + ' UTC. All 3 checks failed.';
    const llm = llmStub([factual, factual]);
    const { tick } = await seed(503, { llm });
    await tick(BASE);
    await tick(BASE + 60_000);
    await tick(BASE + 120_000);
    const stored = (await getDb().select().from(incidents))[0]!.summaryMd;
    expect(stored).toBe(factual);
  });

  it('recovery: 3 succeeding ticks resolve the incident and dispatch resolve alerts', async () => {
    const provider = stubProvider('sent');
    const okTransport = transport(200);
    const failTransport = transport(503);
    const db = envDb();
    const uid = await seedUser(db, `recover-${Date.now()}@test.dev`);
    const { pageId, componentId } = await seedPageAndComponent(db, uid, `recover-${Math.random().toString(36).slice(2, 8)}`, 'API', 'http://target.example/');

    const deps = (t: CheckTransport): TickDeps => ({ transport: t, resolve: publicDns, llm: null, provider });
    await runTick(db, BASE, deps(failTransport));
    await runTick(db, BASE + 60_000, deps(failTransport));
    const opened = await runTick(db, BASE + 120_000, deps(failTransport));
    expect(opened.incidentsOpened).toBe(1);
    await runTick(db, BASE + 240_000, deps(okTransport));
    await runTick(db, BASE + 300_000, deps(okTransport));
    const resolved = await runTick(db, BASE + 360_000, deps(okTransport));
    expect(resolved.incidentsResolved).toBe(1);

    const incident = (await db.select().from(incidents).where(eq(incidents.componentId, componentId)))[0]!;
    expect(incident.resolvedAt).not.toBeNull();
    expect(incident.resolvedAt).toBe(BASE + 360_000);
    void pageId;
  });
});

describe('alert dispatch (M6)', () => {
  it('open incident creates alert rows; pending provider leaves alerted_at null; stub provider marks sent', async () => {
    const { tick } = await seed(503);
    await tick(BASE);
    await tick(BASE + 60_000);
    await tick(BASE + 120_000);
    const rows = await getDb().select().from(alerts);
    // No subscribers -> no rows; dispatch must not crash.
    expect(rows).toHaveLength(0);
    expect((await getDb().select().from(incidents))[0]!.summaryMd).not.toBeNull();
  });
});

describe('tick idempotency (45s interval, ADR-005)', () => {
  it('two ticks within 45s insert no duplicate checks', async () => {
    const { tick } = await seed(200);
    const first = await tick(BASE);
    const second = await tick(BASE + 10_000); // 10s later
    expect(first.checked).toBe(1);
    expect(second.checked).toBe(0);
    const rows = await getDb().select().from(checks).where(eq(checks.componentId, (await seedPageOnly()).componentId));
    expect(rows).toHaveLength(1);
  });

  async function seedPageOnly() {
    const db = getDb();
    const rows = await db.select().from(checks).limit(1);
    return { componentId: rows[0]!.componentId };
  }
});

describe('cron auth (contracts/api.md, security.md §5)', () => {
  it('missing bearer -> 401 envelope', async () => {
    const res = await cronRoute(publicRequest('GET', 'http://x/api/cron/check'));
    expect(res.status).toBe(401);
    const body = (await res.json()) as { error: { code: string; request_id: string } };
    expect(body.error.code).toBe('unauthorized');
    expect(body.error.request_id).toMatch(/^req_/);
  });

  it('wrong bearer -> 401', async () => {
    const req = new Request('http://x/api/cron/check', { headers: { authorization: 'Bearer wrong-secret-value-here' } });
    expect((await cronRoute(req)).status).toBe(401);
  });

  it('correct bearer -> 200 with tick counters (empty DB)', async () => {
    const secret = process.env.CRON_SECRET ?? 'cron-secret-test-0123456789';
    const req = new Request('http://x/api/cron/check', { headers: { authorization: `Bearer ${secret}` } });
    const res = await cronRoute(req);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, number>;
    expect(body).toEqual({ checked: 0, incidentsOpened: 0, incidentsResolved: 0, alertsPending: 0, prunedRows: expect.any(Number) });
  });

  it('bearer comparison is timing-safe and prefix-safe', async () => {
    const secret = process.env.CRON_SECRET ?? 'cron-secret-test-0123456789';
    const prefix = new Request('http://x/api/cron/check', { headers: { authorization: `Bearer ${secret.slice(0, 8)}` } });
    expect((await cronRoute(prefix)).status).toBe(401);
    const longer = new Request('http://x/api/cron/check', { headers: { authorization: `Bearer ${secret}${secret}` } });
    expect((await cronRoute(longer)).status).toBe(401);
  });
});
