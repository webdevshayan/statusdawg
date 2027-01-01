# StatusDawg — Architecture

Next.js 15 (App Router) on Vercel · Turso (libSQL) via Drizzle · Vercel Cron ·
Resend (optional) · LLM via OpenAI-compatible API (OpenRouter default).

## Write/check path (one cron tick)

```
  Vercel Cron (*/1)   or   GitHub Actions heartbeat (ADR-005)
        │  Authorization: Bearer CRON_SECRET (timingSafeEqual)
        ▼
┌──────────────────── /api/cron/check ─────────────────────────┐
│                                                              │
│  1. load components ──► SSRF-guarded fetcher (ADR-001)       │
│        │   GET check_url · 30s timeout · ≤3 redirects        │
│        │   DNS re-resolved + blocklist re-checked per hop    │
│        ▼                                                     │
│  2. store: checks(status_code, latency_ms, checked_at)       │
│        + components.last_status / last_checked_at            │
│        ▼                                                     │
│  3. incident state machine (ADR-002)                         │
│        │   3×fail → open · 3×ok → resolve                    │
│        │   1 open incident/component (partial unique index)  │
│        ▼                                                     │
│  4. on open → LLM summary (ADR-003)                          │
│        │   structured JSON in → fact guard → summary_md      │
│        │                       └ reject → template fallback  │
│        │   (≤10s budget; write-once per incident)            │
│        ▼                                                     │
│  5. alert dispatcher (ADR-004)                               │
│        │   open/resolve × verified subscribers               │
│        ├─ Resend configured → send, status='sent'            │
│        └─ absent → status='pending', alerted_at null         │
│                    ("delivery pending", never throws)        │
│  6. retention prune (best-effort) → checks ≤90d,             │
│     alerts ≤180d, 100k-row cap/component                     │
└──────────────────────────────────────────────────────────────┘
        │
        ▼
  Turso: users · pages · components · checks · incidents ·
         subscribers · alerts                (contracts/data.md)
```

## Public read path

```
  browser ──► GET /status/{slug}        (app/status/[slug]/page.tsx)
                │  unknown slug → 404
                ├─ server query: components + last_status, checks history,
                │  uptime_30d, open incidents
                ├─ summary_md sanitized server-side (security.md §2)
                └─ HTML + CSP: default-src 'self'; script-src 'self'
                                          + s-maxage=30 cache

  browser ──► GET /status/{slug}/api ──► JSON snapshot, standard envelope
                                          (s-maxage=30, stale-while-revalidate=60)
```

## Application routes

```
  /                     marketing/landing
  /dashboard            session-gated: pages + components CRUD
  /status/[slug]        public page (+ /status/[slug]/api route handler)
  /api/auth/*           Auth.js credentials (register/login/logout/me)
  /api/pages, /api/components   session CRUD (owner-scoped, 404 not 403)
  /api/verify           subscriber token verification (single-use, 24h)
  /api/cron/check       CRON_SECRET bearer; tick orchestrator
  /api/health           liveness + DB ping
```

## Key invariants
- Every rule above maps to a test gate in plan.md M0–M6 and contracts/*.md.
- `checks` growth is bounded by retention — merge-blocking gate (data.md).
- Absent optional providers (Resend, LLM key) degrade gracefully, never crash
  (ADR-003, ADR-004).
- Public output is sanitized server-side; CSP restricts script sources.
