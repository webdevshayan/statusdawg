# Data Contract (Drizzle + Turso / libSQL)

Timestamps are `integer` epoch milliseconds, UTC. Primary keys are 24-char
app-generated text ids (URL-safe, sortable). Every table carries `created_at`.

## users
| column | type | rules |
|---|---|---|
| id | text PK | |
| email | text | unique, lowercase-normalized, `^\S+@\S+\.\S+$` |
| password_hash | text | scrypt (node:crypto, N=16384,r=8,p=1), `scrypt$salt$hash` |

## pages
| column | type | rules |
|---|---|---|
| id | text PK | |
| user_id | text | FK → users.id ON DELETE CASCADE |
| name | text | 1–80 chars after trim |
| slug | text | unique; `^[a-z0-9][a-z0-9-]{1,62}$`; reserved: api, admin, www, status, health |

## components
| column | type | rules |
|---|---|---|
| id | text PK | |
| page_id | text | FK → pages.id ON DELETE CASCADE |
| name | text | 1–80 chars |
| check_url | text | http/https only, no userinfo; SSRF-validated at write (security.md §1) |
| last_status | text | `'up' | 'down' | null`; null = never checked |
| last_checked_at | integer | null = never checked |

## checks (append-only; retention below is merge-blocking)
| column | type | rules |
|---|---|---|
| id | text PK | |
| component_id | text | FK → components.id ON DELETE CASCADE |
| status_code | integer | null = network error / timeout / DNS failure / SSRF block |
| latency_ms | integer | 0–30000; null iff status_code null |
| checked_at | integer | epoch ms |

## incidents
| column | type | rules |
|---|---|---|
| id | text PK | |
| component_id | text | FK → components.id ON DELETE CASCADE |
| started_at | integer | epoch ms |
| resolved_at | integer | null = open |
| summary_md | text | null until written; write-once (M4 gate) |

Partial unique index `incidents(component_id) WHERE resolved_at IS NULL`
enforces "single open incident per component" at the storage layer (ADR-002).

## subscribers
| column | type | rules |
|---|---|---|
| id | text PK | |
| page_id | text | FK → pages.id ON DELETE CASCADE |
| email | text | lowercase-normalized |
| verified_at | integer | null = unverified; never receives alerts |
| verify_token | text | 32-byte crypto-random hex, single-use |
| verify_expires_at | integer | created_at + 24h |

Unique `(page_id, email)`; re-subscribing refreshes token + expiry only.

## alerts (dispatch log — implements orchestrator decision 1 / ADR-004)
| column | type | rules |
|---|---|---|
| id | text PK | |
| incident_id | text | FK → incidents.id ON DELETE CASCADE |
| subscriber_id | text | FK → subscribers.id ON DELETE CASCADE |
| event | text | `'open' | 'resolve'` |
| status | text | `'pending' | 'sent' | 'failed' | 'skipped'` |
| alerted_at | integer | null = delivery pending (ADR-004) |

Unique `(incident_id, subscriber_id, event)` — idempotent re-dispatch.

## Indexes
- `pages(user_id)`; unique `pages(slug)`
- `components(page_id)`
- `checks(component_id, checked_at DESC)` — the hot query path (history, uptime)
- `incidents(component_id, started_at DESC)`
- `subscribers(page_id)`; `subscribers(verify_token)`
- `alerts(incident_id)`; unique triple above

## Retention policy (memory/leak gate — merge-blocking)
- `checks`: keep 90 days. The daily prune step inside the cron tick deletes
  rows with `checked_at < now − 90d`. Hard cap 100k rows per component; when
  exceeded, the oldest rows beyond the cap are deleted in the same step.
- `alerts`: keep 180 days, same prune step.
- `subscribers`: unverified rows (`verified_at IS NULL`) older than 30 days
  deleted in the same prune step (they can never receive alerts and their
  verify links expired after 24h). Verified subscribers are kept.
- `incidents`: kept indefinitely — deliberate slow-growth decision (one row
  per incident, minutes-to-days apart; historical records back the public
  status page).
Test gates:
- Seed rows at ages 89d / 90d / 91d → only the 91d row is pruned (boundary kept).
- Component with 100,005 rows → 100,000 remain, oldest 5 removed.
- Prune failure is logged and does not fail the check tick.

## Migrations (reversible)
- `drizzle-kit generate` produces the up SQL; every migration ships a
  hand-written down script `drizzle/down/NNNN_*.sql` in the same commit.
- Rule: a migration without its down script does not merge.
Test gates:
- CI applies up → down → up on a scratch Turso DB; schema fingerprint after the
  second up equals the fingerprint after the first up.
- Down script on a populated DB is lossy (documented) but must not error.
