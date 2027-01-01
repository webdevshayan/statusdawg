# ADR-006: Custom domains and SMS — deferred (non-goal v0.1)

Date: 2027-01-01 · Status: Accepted · Scope: stretch, metadata only (orchestrator decision 4)

## Context
Orchestrator decision 4 places the $9/mo custom domain and SMS alerting in the
stretch bucket, not v0.1.

## Decision
- v0.1 ships neither: no columns, no routes, no UI.
- Pages live at `/status/{slug}` on the platform domain; email is the only
  alert channel (ADR-004).
- Revisit criteria: paying customers (the $9/mo tier) or operator demand for
  SMS. Custom domains then add a `domain` column on pages plus Vercel domains
  API wiring (TLS handled by Vercel); SMS adds a third provider behind the
  ADR-004 abstraction.

## Consequences
- Zero code and schema cost in v0.1; the ADR-004 provider seam is the only
  forward-compatibility commitment.
- Domain justification: billing-coupled features before demonstrated demand
  are complexity with no user attached.
