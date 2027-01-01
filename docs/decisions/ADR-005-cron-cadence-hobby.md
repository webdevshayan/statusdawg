# ADR-005: Cron cadence on Vercel Hobby

Date: 2027-01-01 · Status: Accepted · Scope: M2/M3 scheduling (orchestrator decision 3)

## Context
vercel.json registers `*/1 * * * *` → `/api/cron/check`. Vercel Hobby-plan
crons are best-effort and may fire less often than every minute, while the
incident machine's detection latency assumes ~1-min ticks.

## Decision
- v0.1 relies on the registered Vercel cron. The endpoint is idempotent and
  safe at any frequency: a per-component minimum interval of 45s prevents
  duplicate `checks` rows on overlapping ticks.
- Documented alternative for true 1-min cadence: a GitHub Actions workflow
  (`schedule: * * * * *`) hitting the same endpoint with CRON_SECRET — same
  contract, zero code change. Recommended once monitors matter.
- Public copy never promises "checked every minute"; it says "checks run
  continuously".

## Consequences
- Detection windows may widen on Hobby; acceptable for a free tier.
- Domain justification: honest scheduling claims are part of the product's
  trust contract; the fix is documentation plus a cheap heartbeat, not claims
  the platform cannot honor.

## Test gates
Tick idempotence gate (M2); cron endpoint contract with/without secret
(api.md); vercel.json schedule matches this ADR when BUILDER scaffolds.
