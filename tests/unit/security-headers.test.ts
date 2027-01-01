/**
 * QA MED-headers gates: every route receives X-Content-Type-Options,
 * X-Frame-Options and Referrer-Policy; the strict CSP stays scoped to
 * /status/* (App Router inline RSC scripts would break under a strict
 * app-wide script-src without a nonce — see next.config.ts).
 */
import { describe, it, expect } from 'vitest';
import nextConfig, { STATUS_CSP } from '../../next.config';

interface HeaderRule {
  source: string;
  headers: Array<{ key: string; value: string }>;
}

async function headerRules(): Promise<HeaderRule[]> {
  const headers = nextConfig.headers;
  if (typeof headers !== 'function') throw new Error('next.config.headers must be a function');
  return (await headers()) as HeaderRule[];
}

describe('baseline security headers (all routes)', () => {
  it('applies nosniff, frame DENY and referrer policy to every route', async () => {
    const all = (await headerRules()).find((r) => r.source === '/:path*');
    expect(all).toBeDefined();
    const byKey = new Map(all!.headers.map((h) => [h.key, h.value]));
    expect(byKey.get('X-Content-Type-Options')).toBe('nosniff');
    expect(byKey.get('X-Frame-Options')).toBe('DENY');
    expect(byKey.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
  });

  it('keeps the strict CSP scoped to /status/* (not app-wide)', async () => {
    const rulesList = await headerRules();
    const cspRules = rulesList.filter((r) =>
      r.headers.some((h) => h.key === 'Content-Security-Policy'),
    );
    expect(cspRules.map((r) => r.source)).toEqual(['/status/:path*']);
    expect(cspRules[0]!.headers.find((h) => h.key === 'Content-Security-Policy')!.value).toBe(STATUS_CSP);
    expect(STATUS_CSP).toContain("frame-ancestors 'none'");
  });
});
