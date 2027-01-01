/**
 * LLM fact-guard tests (security.md §4, ADR-003): fabricated integers,
 * timestamps, times, and entities are rejected; summaries built only from
 * the structured input pass (no false rejection).
 */
import { describe, it, expect } from 'vitest';
import { guardSummary, type SummaryInput } from '../../src/lib/llm/guard';
import { templateSummary } from '../../src/lib/llm/template';
import { systemPrompt } from '../../src/lib/llm/summary';

const T0 = 1_770_000_000_000; // 2026-02-02T06:40:00.000Z-ish; use explicit ISOs

function input(overrides: Partial<SummaryInput> = {}): SummaryInput {
  return {
    pageName: 'Acme',
    componentName: 'API',
    incidentStartedAt: T0,
    incidentStartedAtIso: '2026-02-02T06:40:00.000Z',
    windowEndAtIso: '2026-02-02T06:55:00.000Z',
    totalChecks: 5,
    failedChecks: 4,
    okChecks: 1,
    statusCodesObserved: [503, 500],
    lastStatusCode: 503,
    checks: [
      { checkedAt: T0, checkedAtIso: '2026-02-02T06:40:00.000Z', checkedAtHHMM: '06:40', statusCode: 503, latencyMs: 1200 },
      { checkedAt: T0 + 180_000, checkedAtIso: '2026-02-02T06:43:00.000Z', checkedAtHHMM: '06:43', statusCode: 500, latencyMs: 900 },
      { checkedAt: T0 + 360_000, checkedAtIso: '2026-02-02T06:46:00.000Z', checkedAtHHMM: '06:46', statusCode: 503, latencyMs: 1500 },
      { checkedAt: T0 + 540_000, checkedAtIso: '2026-02-02T06:49:00.000Z', checkedAtHHMM: '06:49', statusCode: null, latencyMs: null },
      { checkedAt: T0 + 720_000, checkedAtIso: '2026-02-02T06:52:00.000Z', checkedAtHHMM: '06:52', statusCode: 200, latencyMs: 210 },
    ],
    ...overrides,
  };
}

describe('guard accepts factual summaries (no false rejection)', () => {
  it('a summary using only input facts passes', () => {
    const summary = 'API returned 503 on 4 checks between 06:40 and 06:52 UTC (2026-02-02T06:40:00.000Z). ' +
      'Status codes observed: 503, 500. Most recent status code was 503.';
    expect(guardSummary(summary, input())).toEqual([]);
  });

  it('a prose summary with input numbers passes', () => {
    const summary = 'The API component failed 4 of 5 checks. The first failure at 06:40 saw status code 503 ' +
      'with latency 1200ms; one check at 06:49 did not complete. Status code 200 appeared once.';
    expect(guardSummary(summary, input())).toEqual([]);
  });

  it('the deterministic template always passes its own guard', () => {
    const violations = guardSummary(templateSummary(input()), input());
    expect(violations).toEqual([]);
  });

  it('a summary with zero numbers passes', () => {
    expect(guardSummary('The API component is reporting failures.', input())).toEqual([]);
  });
});

describe('guard rejects fabricated facts', () => {
  it('rejects an invented root cause with a fabricated number', () => {
    const summary = 'Root cause: DDoS attack peaked at 9999 requests per second.';
    expect(guardSummary(summary, input())).not.toEqual([]);
    expect(guardSummary(summary, input()).some((v) => v.includes('9999'))).toBe(true);
  });

  it('rejects an invented duration', () => {
    const summary = 'The incident lasted 42 minutes and was caused by a database failover.';
    const violations = guardSummary(summary, input());
    expect(violations.some((v) => v.includes('42'))).toBe(true);
  });

  it('rejects an ISO timestamp absent from the input', () => {
    const summary = 'Failures began at 2026-02-02T09:15:00.000Z.';
    expect(guardSummary(summary, input())).not.toEqual([]);
  });

  it('rejects a clock time absent from the input check series', () => {
    const summary = 'API returned 503 on 4 checks between 07:10 and 07:20 UTC.';
    const violations = guardSummary(summary, input());
    expect(violations.some((v) => v.includes('07:10') || v.includes('07:20'))).toBe(true);
  });

  it('rejects a status code never observed in the input', () => {
    const summary = 'API returned 502 on 4 checks.';
    expect(guardSummary(summary, input())).not.toEqual([]);
  });

  it('rejects fabricated check counts', () => {
    const summary = 'API returned 503 on 14 checks between 06:40 and 06:52 UTC.';
    const violations = guardSummary(summary, input());
    expect(violations.some((v) => v.includes('14'))).toBe(true);
  });

  it('rejects integers embedded in fabricated sentences while allowing real ones', () => {
    const summary = 'At 06:43 the API emitted 500 with 900ms latency; recovery is expected within 30 minutes.';
    const violations = guardSummary(summary, input());
    expect(violations.some((v) => v.includes('30'))).toBe(true);
    expect(violations).toHaveLength(1);
  });
});

describe('system prompt carries the no-fabrication contract', () => {
  it('instructs the model to use only input numbers and timestamps', () => {
    const prompt = systemPrompt();
    expect(prompt).toContain('ONLY numbers and timestamps present in the input JSON');
    expect(prompt).toContain('Invent no causes');
  });
});
