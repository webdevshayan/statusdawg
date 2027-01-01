# API Contract

Same-origin Next.js route handlers; JSON in/out unless HTML noted. Session auth
= HTTP-only cookie set by Auth.js (M1). All non-2xx bodies use the envelope.

## Error envelope (every non-2xx)

```json
{ "error": { "code": "validation_error", "message": "check_url scheme must be http(s)", "request_id": "req_01H..." } }
```

Codes: `validation_error` 422 · `unauthorized` 401 · `not_found` 404 ·
`conflict` 409 · `rate_limited` 429 · `internal` 500. `request_id` is logged
server-side under the same id.

## Routes

### Auth
| Route | Method | Notes |
|---|---|---|
| `/api/auth/register` | POST | `{email, password}`, password ≥8 chars; starts session |
| `/api/auth/login` | POST | generic `unauthorized` on bad creds (no user enumeration) |
| `/api/auth/logout` | POST | clears session cookie |
| `/api/auth/me` | GET | `{id, email}` or 401 |

### Pages and components (session required)
| Route | Method | Notes |
|---|---|---|
| `/api/pages` | GET, POST | list own pages; create `{name, slug}` |
| `/api/pages/{id}` | GET, PATCH, DELETE | owner-scoped; DELETE cascades |
| `/api/pages/{id}/components` | GET, POST | create `{name, check_url}`; SSRF-validated |
| `/api/components/{id}` | PATCH, DELETE | owner-scoped via join |

Ownership violations return 404, not 403 — no existence leak.

### Public
| Route | Method | Notes |
|---|---|---|
| `/status/{slug}` | GET | HTML page (`app/status/[slug]/page.tsx`); 404 unknown slug |
| `/status/{slug}/api` | GET | JSON snapshot, shape below; `s-maxage=30, stale-while-revalidate=60` |
| `/status/{slug}/subscribe` | POST | `{email}`; always `{status:"ok"}` (no enumeration) |
| `/api/verify?token=` | GET | sets `verified_at`; invalid/expired → neutral page |
| `/api/cron/check` | GET | `Authorization: Bearer $CRON_SECRET`; runs one tick |
| `/api/health` | GET | `{status:"ok", db:"ok"}`; 503 + `db:"down"` on failure |

`GET /status/{slug}/api` 200 shape:

```json
{
  "slug": "acme",
  "page_name": "Acme",
  "overall": "up",
  "components": [
    { "name": "API", "status": "up", "last_checked_at": 1735700000000,
      "uptime_30d": 99.87, "open_incident_since": null }
  ],
  "incidents": [
    { "component": "API", "started_at": 1735600000000, "resolved_at": null,
      "summary_md": "API returned 503 on 14 checks between 10:00 and 10:14 UTC" }
  ],
  "generated_at": 1735700000000
}
```

`overall` = `down` when any component has an open incident, else `up`.

### `/api/cron/check` tick contract
1. Constant-time bearer compare vs `CRON_SECRET`; mismatch → 401 `unauthorized`.
2. Load all components; per component run the check (M2), insert `checks`,
   update `last_status`/`last_checked_at`, feed the state machine (M3).
3. Newly opened incidents: build structured summary input, request LLM summary
   (M4, ≤10s, guard + template fallback); write `summary_md` once.
4. open→resolved transitions dispatch `resolve` alerts; new incidents dispatch
   `open` alerts (M6, provider abstraction ADR-004).
5. Best-effort retention prune (data.md); prune errors never fail the tick.

Response: `{ "checked": n, "incidents_opened": n, "incidents_resolved": n,
"alerts_pending": n, "pruned_rows": n }`.

## Rate limits (in-memory token bucket per instance, v0.1)

| Endpoint | Limit | Key | Exceeded |
|---|---|---|---|
| POST `/api/auth/register` | 5 / hour | IP | 429 |
| POST `/api/auth/login` | 10 / 15 min | IP | 429 |
| POST `/status/{slug}/subscribe` | 5 / hour | IP+slug | 429 |
| GET `/api/verify` | 20 / hour | IP | 429 |
| `/api/pages*`, `/api/components*` | 60 / min | user id | 429 |
| Public GETs | none | — | served from cache |

Clock is injectable so tests never sleep.

## Test gates
- Every 4xx/5xx body parses as the envelope and carries a `request_id` present
  in server logs.
- Unauthenticated CRUD → 401; foreign-owned id → 404; bad slug format → 422.
- `/api/cron/check` without or with a wrong bearer → 401; correct secret → 200.
- Rate-limit tests use the injected clock (no sleeps in CI).
- `/status/{slug}/api` for an unknown slug → 404 envelope.
