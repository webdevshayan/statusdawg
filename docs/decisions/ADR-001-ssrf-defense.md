# ADR-001: SSRF defense for user-supplied check URLs

Date: 2027-01-01 · Status: Accepted · Scope: M2 check engine, M1 write validation

## Context
Components point at arbitrary user-supplied `check_url`s. The checker runs on
Vercel and can reach internal networks and cloud metadata endpoints
(169.254.169.254). A checker that fetches attacker URLs is a classic SSRF pivot
into whatever the deployment can see.

## Decision
Validate at write time and re-validate at every request and every redirect hop:
http/https schemes only; no userinfo; resolve DNS and reject any A/AAAA record
in the private/reserved ranges listed in contracts/security.md; max 3
redirects; 30s timeout; blocklist hits are recorded as failed checks
(`status_code` null) so incident counting stays truthful.

## Consequences
- DNS re-resolution per hop costs latency but closes the redirect/rebinding
  hole; correctness beats throughput at v0.1 scale.
- Users cannot monitor intranet URLs — acceptable: the product monitors
  public services.
- Domain justification: a free public status-page checker must never become a
  free internal-network port scanner.

## Test gates
The security.md §1 battery runs in CI; any newly discovered bypass class adds
a case there before the fix merges.
