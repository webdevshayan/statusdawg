/**
 * Summary orchestration (M4 gates): hallucination -> guard reject -> one
 * retry -> template; slow/absent LLM -> template; factual output accepted.
 */
import { describe, it, expect } from 'vitest';
import { generateSummary } from '../../src/lib/llm/summary';
import { createOpenAiCompatClient, type LlmClient } from '../../src/lib/llm/client';
import type { SummaryInput } from '../../src/lib/llm/guard';

const input: SummaryInput = {
  pageName: 'Acme',
  componentName: 'API',
  incidentStartedAt: 1_770_000_000_000,
  incidentStartedAtIso: '2026-02-02T06:40:00.000Z',
  windowEndAtIso: '2026-02-02T06:52:00.000Z',
  totalChecks: 3,
  failedChecks: 3,
  okChecks: 0,
  statusCodesObserved: [503],
  lastStatusCode: 503,
  checks: [
    { checkedAt: 1_770_000_000_000, checkedAtIso: '2026-02-02T06:40:00.000Z', checkedAtHHMM: '06:40', statusCode: 503, latencyMs: 1200 },
    { checkedAt: 1_770_000_180_000, checkedAtIso: '2026-02-02T06:43:00.000Z', checkedAtHHMM: '06:43', statusCode: 503, latencyMs: 1300 },
    { checkedAt: 1_770_000_360_000, checkedAtIso: '2026-02-02T06:46:00.000Z', checkedAtHHMM: '06:46', statusCode: 503, latencyMs: 1400 },
  ],
};

function stubClient(responses: Array<string | null>): LlmClient & { calls: number } {
  let i = 0;
  const client: LlmClient & { calls: number } = {
    calls: 0,
    async complete() {
      client.calls += 1;
      const value = responses[Math.min(i, responses.length - 1)];
      i += 1;
      return value ?? null;
    },
  };
  return client;
}

describe('generateSummary guard + fallback flow', () => {
  it('accepts a factual LLM answer (source llm, no template)', async () => {
    const factual = 'API returned 503 on 3 checks between 06:40 and 06:46 UTC. All 3 checks failed; ' +
      'the most recent status code was 503.';
    const result = await generateSummary(input, { llm: stubClient([factual, factual]) });
    expect(result.source).toBe('llm');
    expect(result.summaryMd).toBe(factual);
  });

  it('a hallucinating stub is rejected by the guard, retried once, then falls back to the template', async () => {
    const hallucination = 'Root cause: a DDoS attack with 9999 requests per second lasted 42 minutes.';
    const client = stubClient([hallucination, hallucination]);
    const result = await generateSummary(input, { llm: client });
    expect(result.source).toBe('template');
    expect(client.calls).toBe(2); // exactly one retry
    expect(result.summaryMd).toContain('3 of 3 checks failed');
    expect(result.summaryMd).not.toContain('DDoS');
    expect(result.summaryMd).not.toContain('9999');
  });

  it('a hallucinating first answer followed by a factual retry succeeds', async () => {
    const hallucination = 'Cause: alien invasion (duration 900 minutes).';
    const factual = 'API returned 503 on 3 checks between 06:40 and 06:46 UTC.';
    const client = stubClient([hallucination, factual]);
    const result = await generateSummary(input, { llm: client });
    expect(result.source).toBe('llm');
    expect(client.calls).toBe(2);
    expect(result.summaryMd).toBe(factual);
  });

  it('an LLM that never answers (timeout -> null) degrades straight to the template', async () => {
    const abortable: typeof fetch = (async (_url, init) =>
      new Promise((_res, rej) => {
        (init as RequestInit).signal?.addEventListener('abort', () => rej(new Error('aborted')));
      })) as typeof fetch;
    const slow = createOpenAiCompatClient({
      baseUrl: 'https://llm.example/v1', apiKey: 'k', model: 'm', timeoutMs: 15, fetchImpl: abortable,
    });
    const result = await generateSummary(input, { llm: slow });
    expect(result.source).toBe('template');
    expect(result.summaryMd).toContain('3 of 3 checks failed');
  });

  it('template output only contains input-derived facts', async () => {
    const result = await generateSummary(input, { llm: null });
    expect(result.source).toBe('template');
    expect(result.summaryMd).toContain('503');
    expect(result.summaryMd).toContain('06:40');
    expect(result.summaryMd).toContain('2026-02-02T06:40:00.000Z');
  });
});
