/**
 * Incident summary orchestration (ADR-003): structured JSON input -> LLM ->
 * fact guard -> (one retry) -> deterministic template fallback. Absent key,
 * timeouts, and guard rejections all degrade to the template; the caller's
 * tick never blocks for more than the configured budget.
 */
import { getEnv } from '../env.ts';
import { createOpenAiCompatClient, type LlmClient, type LlmMessage } from './client.ts';
import { guardSummary, type SummaryInput } from './guard.ts';
import { templateSummary } from './template.ts';

/** System prompt: the no-fabrication contract, verbatim in spirit (ADR-003). */
export function systemPrompt(): string {
  return [
    'You write short incident summaries for a public status page.',
    'STRICT RULES:',
    '1. Use ONLY numbers and timestamps present in the input JSON.',
    '2. Invent no causes, no root-cause guesses, no entities, no durations,',
    '   no locations, and no numbers that are not in the input JSON.',
    '3. Timestamps must be copied verbatim from the input JSON (ISO form or',
    '   the HH:MM times it contains).',
    '4. 2-4 sentences of plain markdown. No headings, no links, no HTML.',
  ].join('\n');
}

function userPrompt(input: SummaryInput): string {
  const facts = {
    page: input.pageName,
    component: input.componentName,
    incident_started_at: input.incidentStartedAtIso,
    window_end_at: input.windowEndAtIso,
    total_checks: input.totalChecks,
    failed_checks: input.failedChecks,
    ok_checks: input.okChecks,
    status_codes_observed: input.statusCodesObserved,
    last_status_code: input.lastStatusCode,
    checks: input.checks.map((c) => ({
      checked_at_iso: c.checkedAtIso,
      checked_at_hhmm: c.checkedAtHHMM,
      checked_at: c.checkedAt,
      status_code: c.statusCode,
      latency_ms: c.latencyMs,
    })),
  };
  return `Structured check facts (the ONLY source of truth):\n${JSON.stringify(facts, null, 2)}\n\nWrite the incident summary.`;
}

export interface SummaryDeps {
  /** undefined = auto (env-configured client); null = no LLM (template);
   *  a client = use it (tests). */
  llm?: LlmClient | null;
  /** Absolute time budget for ALL LLM work, ms (<= 10000). */
  budgetMs?: number;
}

function defaultLlmClient(): LlmClient | null {
  const env = getEnv();
  if (!env.OPENROUTER_API_KEY) return null;
  return createOpenAiCompatClient({
    baseUrl: env.LLM_BASE_URL,
    apiKey: env.OPENROUTER_API_KEY,
    model: env.LLM_MODEL,
    timeoutMs: env.LLM_TIMEOUT_MS,
  });
}

/**
 * Generate the summary for one incident: LLM attempt -> guard -> one retry
 * -> template fallback. Always returns markdown; never throws.
 */
export async function generateSummary(
  input: SummaryInput,
  deps: SummaryDeps = {},
): Promise<{ summaryMd: string; source: 'llm' | 'template' }> {
  const fallback = (): { summaryMd: string; source: 'template' } => ({
    summaryMd: templateSummary(input),
    source: 'template',
  });
  const llm = deps.llm === undefined ? defaultLlmClient() : deps.llm;
  if (!llm) return fallback();

  const messages: LlmMessage[] = [
    { role: 'system', content: systemPrompt() },
    { role: 'user', content: userPrompt(input) },
  ];
  // One attempt + one retry on guard rejection (security.md §4).
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const content = await llm.complete(messages);
    if (content === null) return fallback(); // timeout/transport: straight to template
    const violations = guardSummary(content, input);
    if (violations.length === 0) return { summaryMd: content, source: 'llm' };
    logGuardViolation(input, violations, attempt);
  }
  return fallback();
}

function logGuardViolation(
  input: SummaryInput,
  violations: string[],
  attempt: number,
): void {
  console.warn(
    JSON.stringify({
      level: 'warn',
      msg: 'llm summary failed fact guard',
      component: input.componentName,
      attempt,
      violations,
    }),
  );
}
