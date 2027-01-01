# Security Contract

## 1. SSRF blocklist for user-supplied `check_url` (ADR-001)
Applied at component write time AND at every check request and redirect hop.

Rules (write time → 422 `invalid_check_url`; run time → failed check):
1. Scheme must be `http` or `https` exactly, after lowercasing. Reject
   `file:`, `data:`, `ftp:`, and any non-special scheme.
2. No userinfo (`user:pass@host`) — deny credentials in the URL.
3. Resolve A + AAAA; if ANY record falls in a blocked range → reject.
   Blocked IPv4: `0.0.0.0/8`, `10.0.0.0/8`, `100.64.0.0/10`, `127.0.0.0/8`,
   `169.254.0.0/16` (covers cloud metadata 169.254.169.254), `172.16.0.0/12`,
   `192.0.0.0/24`, `192.168.0.0/16`, `198.18.0.0/15`, `192.0.2.0/24`,
   `198.51.100.0/24`, `203.0.113.0/24`, `224.0.0.0/4`, `240.0.0.0/4`.
   Blocked IPv6: `::/128`, `::1/128`, `fc00::/7`, `fe80::/10`,
   `::ffff:0:0/96` (mapped IPv4 re-checked as IPv4).
4. Redirects: max 3; each hop re-resolves DNS and re-applies rules 1–3.
   A redirect into a blocked range aborts the check (recorded as failure).
5. Timeout 30s per request; `latency_ms` capped at 30000.
6. Blocklist-hit or network-failed checks insert a `checks` row with
   `status_code: null` so incident counting stays honest.

Test gates:
- Table-driven unit battery: each CIDR boundary, mapped-IPv6 form, and
  `169.254.169.254`.
- `http://127.0.0.1/`, `http://[::1]/`, `http://user@10.0.0.1/`,
  `file:///etc/passwd` → write-time 422.
- Local redirect fixture: hop 2 → `169.254.169.254` → check aborted at that
  hop, row has `status_code` null, failure counter increments.

## 2. Markdown sanitization for public pages
`incidents.summary_md` is LLM-generated and therefore untrusted.
- Rendered server-side only via an allowlist sanitizer: `p, br, strong, em,
  code, pre, ul, ol, li, a[href]` with http/https-only hrefs and
  `rel="nofollow noopener"` forced. Scripts, inline event handlers, styles,
  and raw HTML are stripped; output is escaped by default.
- CSP on public pages: `default-src 'self'; script-src 'self';
  style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'`.

Test gates:
- Fixture battery (`<script>`, `<img onerror>`, `javascript:` href, `<style>`,
  broken/nested tags) → none survive into the rendered HTML; CI snapshots the
  rendered fixture.
- Header assert: CSP present on `/status/[slug]` responses.

## 3. Subscriber verification + anti-abuse
- Verify token: 32-byte crypto-random hex; 24h expiry; single use (nulled on
  success); constant-time compare.
- Emails lowercase-normalized; the subscribe response is identical for new,
  duplicate, and unknown states — no enumeration.
- Rate limits per api.md; 429 bodies use the standard envelope.
- Unverified subscribers (`verified_at` null) are filtered out at dispatch.

Test gates:
- Reused token fails; expired token (injected clock) fails; valid token sets
  `verified_at` exactly once.
- Dispatch over mixed verified/unverified rows alerts only verified ones.

## 4. LLM no-fabrication contract (ADR-003)
- Input: structured JSON only — incident window, per-check
  `{checked_at, status_code, latency_ms}` series, page/component names. Never
  page bodies, never arbitrary user text.
- System prompt states: use only numbers and timestamps present in the input
  JSON; invent no causes, durations, or entities (full text lives in code and
  ADR-003).
- Post-guard: extract every integer and ISO-like timestamp from the summary;
  each must exist in the input JSON. Violation → one retry → deterministic
  template fallback built from the same JSON.

Test gates:
- Canned "hallucinating" stub → guard rejects → template used, `summary_md`
  still written once.
- Known-good summary fixture passes the guard (no false rejection).

## 5. Cron auth + secrets
- `/api/cron/check` bearer token compared with `timingSafeEqual`.
- Secrets only via env, validated at boot (plan.md table); never logged;
  `.env*` gitignored from M0.

Test gates:
- Missing/wrong bearer → 401 envelope; correct bearer → 200.
- Boot fails when a required secret is absent; no secret string appears in
  logs or error messages.

## 6. Auth/session
- scrypt password hashing (node:crypto), per-user random salt; generic failure
  copy on login.
- Session cookie: HTTP-only, Secure, SameSite=Lax; `AUTH_SECRET` ≥32 chars
  enforced at boot.

Test gates:
- Integration test asserts cookie flags on login.
- Login lockout is delivered by the api.md rate limit, not ad-hoc logic.
