/**
 * ONE gated real-LLM integration test (orchestrator task): skips without
 * OPENROUTER_API_KEY; with it, runs one real summary generation through the
 * OpenRouter-compatible client and asserts the summary's facts are derived
 * from the structured input only (fact guard re-run on the real output).
 * Never prints the key.
 */
import { describe, it, expect } from 'vitest';
import { generateSummary } from '../../src/lib/llm/summary';
import { guardSummary, type SummaryInput } from '../../src/lib/llm/guard';
import { getEnv } from '../../src/lib/env';

const hasKey = (() => {
  try {
    return Boolean(getEnv().OPENROUTER_API_KEY);
  } catch {
    return false;
  }
})();

const T0 = Date.now() - 5 * 60_000;

const input: SummaryInput = {
  pageName: 'Acme',
  componentName: 'API',
  incidentStartedAt: T0,
  incidentStartedAtIso: new Date(T0).toISOString(),
  windowEndAtIso: new Date(T0 + 3 * 60_000).toISOString(),
  totalChecks: 3,
  failedChecks: 3,
  okChecks: 0,
  statusCodesObserved: [503, 500],
  lastStatusCode: 500,
  checks: [
    { checkedAt: T0, checkedAtIso: new Date(T0).toISOString(), checkedAtHHMM: new Date(T0).toISOString().slice(11, 16), statusCode: 503, latencyMs: 1200 },
    { checkedAt: T0 + 60_000, checkedAtIso: new Date(T0 + 60_000).toISOString(), checkedAtHHMM: new Date(T0 + 60_000).toISOString().slice(11, 16), statusCode: 503, latencyMs: 1350 },
    { checkedAt: T0 + 120_000, checkedAtIso: new Date(T0 + 120_000).toISOString(), checkedAtHHMM: new Date(T0 + 120_000).toISOString().slice(11, 16), statusCode: 500, latencyMs: 1110 },
  ],
};

describe.skipIf(!hasKey)('real LLM summary generation (gated on OPENROUTER_API_KEY)', () => {
  it('generates a real summary whose facts all derive from the structured input', async () => {
    const result = await generateSummary(input); // default client = real OpenRouter
    expect(result.summaryMd.length).toBeGreaterThan(10);

    // The guard (same one applied in the pipeline) must accept the real output.
    const violations = guardSummary(result.summaryMd, input);
    expect(violations).toEqual([]);

    if (result.source === 'llm') {
      // A real LLM answer should reference input facts, not invent them.
      expect(result.summaryMd).toMatch(/API/);
      // Every integer appearing in the summary must be an input fact
      // (timestamps and clock times are checked by the guard, excluded here).
      const withoutTimes = result.summaryMd
        .replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?Z?/g, ' ')
        .replace(/\b\d{1,2}:\d{2}\b/g, ' ');
      const integers = withoutTimes.match(/\d+/g) ?? [];
      const allowed = new Set<number>([
        input.totalChecks, input.failedChecks, input.okChecks, ...input.statusCodesObserved,
        ...input.checks.flatMap((c) => [c.checkedAt, c.latencyMs ?? 0]),
        input.incidentStartedAt,
      ]);
      for (const int of integers) {
        expect(allowed.has(Number(int)), `integer ${int} must exist in input`).toBe(true);
      }
    } else {
      // Template fallback is acceptable (e.g. provider hiccup) — still factual.
      expect(result.summaryMd).toContain('3 of 3 checks failed');
    }
  }, 15000);
});
