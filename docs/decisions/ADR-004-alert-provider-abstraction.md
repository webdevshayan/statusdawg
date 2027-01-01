# ADR-004: Alert provider abstraction — degrade when Resend is absent

Date: 2027-01-01 · Status: Accepted · Scope: M6 (orchestrator decision 1)

## Context
RESEND_API_KEY is not present in this environment. Subscriber alerting must
not block shipping, and an alerting system that silently drops messages is a
lie to subscribers.

## Decision
Dispatch goes through a provider interface with two implementations:
- `ResendProvider` — used when RESEND_API_KEY + ALERT_FROM_EMAIL are set;
  writes `status='sent'/'failed'` and `alerted_at` on attempt.
- `PendingProvider` — default when absent; writes `status='pending'`,
  `alerted_at` null ("delivery pending"). No code path throws on missing keys.

A later deploy with keys configured can re-drive still-pending `open` rows for
still-open incidents; `resolve` events are never re-sent after the fact.

## Consequences
- v0.1 ships without email delivery; the UI/API can show "delivery pending".
- Env validation marks Resend vars optional; health and ticks are unaffected.
- Domain justification: persisted pending state makes the drop visible and
  recoverable instead of silent.

## Test gates
M6 gates: unconfigured → pending rows, no exception; stub provider →
`alerted_at` set, `status='sent'`.
