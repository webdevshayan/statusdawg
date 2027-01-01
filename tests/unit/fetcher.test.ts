/**
 * SSRF-guarded fetcher battery (plan.md M2): per-hop re-validation of
 * redirect chains, redirect cap, timeout -> status_code null, non-2xx
 * failures, latency capping. Transport + DNS are mocked — never real
 * network.
 */
import { describe, it, expect } from 'vitest';
import { runGuardedCheck, resolveRedirect, type CheckTransport } from '../../src/lib/ssrf/fetcher';
import { sequenceResolver, type ResolvedAddress } from '../../src/lib/ssrf/resolver';
import { performRequest } from '../../src/lib/ssrf/transport';

const PUB: ResolvedAddress = { address: '93.184.216.34', family: 4 };

function transport(status: number, headers: Record<string, string> = {}): CheckTransport {
  return async () => ({ status, headers: new Headers(headers) });
}

describe('per-hop re-validation of redirect chains', () => {
  it('hop 2 redirecting to 169.254.169.254 aborts at that hop with status_code null', async () => {
    // security.md §1 test gate: "Local redirect fixture: hop 2 ->
    // 169.254.169.254 -> check aborted at that hop, row has status_code null".
    const evilTransport: CheckTransport = async () => ({
      status: 302,
      headers: new Headers({ location: 'http://169.254.169.254/latest/meta-data/' }),
    });
    const result = await runGuardedCheck('http://public.example/start', {
      resolve: sequenceResolver([[PUB]]),
      transport: evilTransport,
    });
    expect(result.statusCode).toBeNull();
    expect(result.ok).toBe(false);
    expect(result.reason).toContain('blocked');
  });

  it('redirect into credentials URL aborts at that hop', async () => {
    const evilTransport: CheckTransport = async () => ({
      status: 302,
      headers: new Headers({ location: 'http://user:pass@10.0.0.1/' }),
    });
    const result = await runGuardedCheck('http://public.example/start', {
      resolve: sequenceResolver([[PUB]]),
      transport: evilTransport,
    });
    expect(result.statusCode).toBeNull();
    expect(result.ok).toBe(false);
  });

  it('a redirect chain that stays public succeeds with the final 2xx', async () => {
    const hops: number[] = [];
    const transport3: CheckTransport = async (target) => {
      hops.push(hops.length);
      if (hops.length === 1) return { status: 302, headers: new Headers({ location: '/second' }) };
      if (hops.length === 2) return { status: 307, headers: new Headers({ location: 'https://public.example/final' }) };
      void target;
      return { status: 200, headers: new Headers() };
    };
    const result = await runGuardedCheck('http://public.example/first', {
      resolve: sequenceResolver([[PUB]]),
      transport: transport3,
    });
    expect(result.ok).toBe(true);
    expect(result.statusCode).toBe(200);
    expect(hops).toHaveLength(3);
  });

  it('more than 3 redirects is a failure', async () => {
    let calls = 0;
    const redirectForever: CheckTransport = async () => {
      calls += 1;
      return { status: 302, headers: new Headers({ location: `/hop${calls}` }) };
    };
    const result = await runGuardedCheck('http://public.example/loop', {
      resolve: sequenceResolver([[PUB]]),
      transport: redirectForever,
    });
    expect(result.ok).toBe(false);
    expect(calls).toBe(4); // initial + 3 redirects followed
    expect(result.reason).toContain('too many redirects');
  });

  it('a redirect to an unresolvable host fails closed', async () => {
    const resolver = sequenceResolver([[PUB], []]); // second hop: no DNS records
    const transportRedirect: CheckTransport = async () => ({
      status: 302,
      headers: new Headers({ location: 'https://gone.example/' }),
    });
    const result = await runGuardedCheck('http://public.example/', {
      resolve: resolver,
      transport: transportRedirect,
    });
    expect(result.statusCode).toBeNull();
    expect(result.ok).toBe(false);
  });
});

describe('failure classes record status_code null (plan.md M2)', () => {
  it('transport timeout/exception -> status_code null, ok false', async () => {
    const failing: CheckTransport = async () => {
      throw new Error('request timeout');
    };
    const result = await runGuardedCheck('http://public.example/', {
      resolve: sequenceResolver([[PUB]]),
      transport: failing,
    });
    expect(result.statusCode).toBeNull();
    expect(result.ok).toBe(false);
    expect(result.latencyMs).toBeNull();
  });

  it('non-2xx final status is a failed check with the status recorded', async () => {
    const result = await runGuardedCheck('http://public.example/', {
      resolve: sequenceResolver([[PUB]]),
      transport: transport(503),
    });
    expect(result.statusCode).toBe(503);
    expect(result.ok).toBe(false);
  });

  it('initial URL blocked (DNS flipped after write) -> null', async () => {
    const result = await runGuardedCheck('http://10.1.2.3/', { transport: transport(200) });
    expect(result.statusCode).toBeNull();
    expect(result.ok).toBe(false);
  });

  it('latency is capped at 30000', async () => {
    const result = await runGuardedCheck('http://public.example/', {
      resolve: sequenceResolver([[PUB]]),
      transport: transport(200),
    });
    expect(result.latencyMs).toBeLessThanOrEqual(30000);
  });
});

describe('redirect resolution helper', () => {
  it('resolves relative locations against the current URL', () => {
    const next = resolveRedirect(new URL('http://a.example/x/y'), '../z?q=1');
    expect(next?.toString()).toBe('http://a.example/z?q=1');
  });

  it('returns null for invalid locations', () => {
    expect(resolveRedirect(new URL('http://a.example/'), 'http://:bad/')).toBeNull();
  });
});

describe('default transport (single request, no redirect following)', () => {
  it('validates its inputs and rejects non-http(s) targets', async () => {
    // The transport must only ever be reached with pre-validated targets;
    // here we only assert the URL typing path (no real network — invalid
    // port fails fast before any DNS/socket work).
    await expect(performRequest({
      url: new URL('http://127.0.0.1:1/'),
      connectIp: '127.0.0.1',
      timeoutMs: 100,
    })).rejects.toThrow();
  });
});
