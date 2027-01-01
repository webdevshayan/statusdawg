# ADR-002: Incident state machine

Date: 2027-01-01 · Status: Accepted · Scope: M3

## Context
A single failed check is noise; one blip is not an outage, so incidents need
hysteresis on both edges. Multiple concurrent open incidents per component
would garble summaries and double-send alerts.

## Decision
Failure = check with `status_code` null or a non-2xx final status.
- OPEN: 3 consecutive failures, and no open incident exists.
- RESOLVE: 3 consecutive successes after open; sets `resolved_at`.
- Consecutive counters reset on any opposite outcome.
- Flap (fewer than 3 consecutive on either side) = no state change.
- Single open incident per component enforced by the partial unique index
  `incidents(component_id) WHERE resolved_at IS NULL`.

## Consequences
- Worst-case detection latency ≈ 3 check intervals (~3 min at 1-min cadence),
  honestly documented given the ADR-005 Hobby-cron caveat.
- Symmetric open/resolve rules keep the machine simple and table-testable.
- Domain justification: status pages must rarely cry wolf — hysteresis on both
  edges is what separates an incident from a blip.

## Test gates
Table-driven sequences in M3 gates; a double-open attempt is a no-op at the
storage layer.
