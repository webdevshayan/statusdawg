# StatusDawg — Baseline Plan

Free status pages with AI-written incident summaries and subscriber alerts.
Owner: ARCHITECT. This file sequences delivery; design decisions live in
`contracts/` and `docs/decisions/`. Every rule below maps to a named test gate.

## Stack (fixed)
Next.js 15 (App Router) · TypeScript strict · Tailwind · Drizzle ORM + Turso ·
Vercel Cron · Resend (optional, may be absent) · LLM via OpenAI-compatible API
(OPENROUTER_API_KEY present; OPENAI_API_KEY is not — provider abstraction).

## Environment contract (validated at boot, zod)

| Var | Required | Behavior when absent |
|---|---|---|
| DATABASE_URL, DATABASE_AUTH_TOKEN | yes | boot fails fast, names the var |
| AUTH_SECRET | yes | boot fails fast |
| CRON_SECRET | yes | boot fails fast |
| OPENROUTER_API_KEY | no | M4 summaries fall back to template (ADR-003) |
| RESEND_API_KEY, ALERT_FROM_EMAIL | no | M6 alerts stored as `pending` (ADR-004) |
| LLM_BASE_URL, LLM_MODEL | no | defaults: OpenRouter endpoint + default model |

## Milestones

### M0 — Scaffold, data layer, env validation
Next.js 15 App Router scaffold, TS strict, Tailwind; Drizzle schema + Turso
client; reversible migrations (contracts/data.md); `/api/health` with DB ping.
Test gates:
- `tsc --noEmit` passes with zero errors.
- Boot with each required var removed fails and names the missing var.
- `/api/health` returns 200 `{status:"ok",db:"ok"}`; 503 when DB unreachable.
- `migrate up → down → up` on an empty DB ends schema-identical to first up.

### M1 — Auth + page/component CRUD
Auth.js credentials auth (scrypt via `node:crypto`), HTTP-only session cookie.
CRUD for pages and components; `check_url` validated by contracts/security.md
SSRF rules at write time; public pages keyed by slug.
Test gates:
- Unauthenticated CRUD → 401; authenticated → 2xx.
- Reading/updating another user's page → 404 (no existence leak).
- Slug `^[a-z0-9][a-z0-9-]{1,62}$`, unique, reserved names rejected.
- `check_url` failing SSRF validation → 422 `invalid_check_url`.

### M2 — Uptime check engine
One tick = GET every component's `check_url`: 30s timeout, max 3 redirects with
DNS re-resolution + blocklist re-validation per hop (ADR-001). Record
`status_code`, `latency_ms`, `checked_at`; network errors store `status_code`
null. Success = final 2xx after redirects. No body parsing in v0.1.
Test gates:
- Unit battery: every blocklisted CIDR + non-http scheme + userinfo URL rejected.
- Redirect chain whose later hop lands on a private IP is rejected at that hop.
- Timeout/DNS failure produces a `checks` row with `status_code` null.
- Idempotent tick: two ticks inside the 45s per-component minimum interval
  insert no duplicate checks (ADR-005).

### M3 — Incident detection
State machine per component (ADR-002): 3 consecutive failed checks → incident
opens; 3 consecutive successes → resolves. Single open incident per component
enforced by a partial unique index.
Test gates:
- Table-driven sequences (exactly-3 failures, 2-failure flaps, recovery) yield
  the expected open / still-open / resolved transitions.
- Second open incident for one component is a no-op (storage constraint holds).

### M4 — LLM incident summary
Input is structured JSON only (incident window, per-check timestamps, status
codes, latencies from `checks`) — never raw page HTML. ≤10s budget; written
once per incident; fact post-guard; deterministic template fallback (ADR-003).
Test gates:
- Post-guard rejects a canned response containing any number/timestamp absent
  from the input JSON.
- LLM stub slower than 10s → template summary; the tick still completes.
- Re-running summary for an incident with `summary_md` set is a no-op.

### M5 — Public status page
`/status/[slug]`: overall + per-component status, recent history, 30-day uptime
%, sanitized incident summaries; `/status/[slug]/api` JSON mirror; CSP header;
`Cache-Control: s-maxage=30`. Markdown sanitized server-side (security.md §2).
Test gates:
- XSS fixture battery (`<script>`, `on*=` handlers, `javascript:` hrefs) leaves
  zero unsanitized markup in rendered HTML.
- Uptime % matches a computed fixture exactly.
- Unknown slug → 404; JSON mirror uses the standard envelope.

### M6 — Subscribers + alert dispatch
Subscribe (rate-limited per IP) → verify email token (24h, single use) →
verified subscriber. On incident open/resolve, dispatch via provider
abstraction (ADR-004): Resend when configured, else rows stored `pending`
(`alerted_at` null) and logged — the app never crashes on an absent provider.
Test gates:
- 6th subscribe from one IP within the hour → 429.
- Expired or reused verify token fails; `verified_at` stays null.
- Unconfigured provider: open/resolve produces `alerts` rows with
  `status='pending'`, no exception; page flows unaffected.
- Stub provider configured: dispatch sets `alerted_at`, `status='sent'`.

## Non-goals for v0.1 (ADR-006)
Custom domains ($9/mo tier) and SMS delivery: metadata only, no code, no
schema impact. Revisit post-v0.1.

## Known risks
- Vercel Hobby crons may not fire every minute → documented GitHub Actions
  heartbeat alternative (ADR-005); detection windows widen accordingly.
- `checks` grows unbounded → retention policy is a merge-blocking gate
  (contracts/data.md).
- In-memory rate limiting is per-instance; acceptable at v0.1 scale, revisit
  on multi-region.
