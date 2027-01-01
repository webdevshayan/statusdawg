# ADR-003: LLM incident summaries — no-fabrication design

Date: 2027-01-01 · Status: Accepted · Scope: M4

## Context
Summaries are published on public pages. LLMs invent plausible causes and
durations; a fabricated "root cause: DDoS" on a customer-facing page is worse
than no summary. OPENROUTER_API_KEY is available (OpenAI-compatible);
OPENAI_API_KEY is not, so the provider must be abstracted.

## Decision
1. Structured input only: prompt receives JSON derived from `checks` and
   `incidents` (timestamps, status codes, latencies, names) — never page HTML.
2. Explicit no-fabrication instruction in the system prompt.
3. Post-generation fact guard: every integer/ISO-timestamp in the output must
   exist in the input JSON; violation → one retry → deterministic template
   fallback built from the same JSON.
4. Provider abstraction via `LLM_BASE_URL`/`LLM_MODEL` env vars, OpenAI-compatible
   wire format (default OpenRouter); one summary per incident (write-once), ≤10s
   budget with template fallback on timeout so the tick never blocks.

## Consequences
- Summaries are conservative, possibly dry — trust over eloquence.
- Absent LLM key or slow provider degrades to template; the feature never
  fails the tick.
- Domain justification: a status page's only asset is trust; summaries may
  state only what the checks table proves.

## Test gates
Guard rejection battery, known-good pass fixture, and timeout→template (M4).
