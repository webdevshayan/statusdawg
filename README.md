# StatusDawg

StatusDawg is a hosted status page service. Create an account, define a
status page with your services, and your subscribers get a public page with
uptime, incidents, and (optionally) LLM-written incident summaries.

## What it does

- Per-user status pages with a slug-based public URL
- Service entries with check results, aggregated uptime on the public page
- Incident tracking with subscriber updates
- Automated checks driven by a cron endpoint (`/api/cron/check`, bearer auth
  via `CRON_SECRET`)
- Optional incident summaries from an OpenAI-compatible LLM (OpenRouter by
  default); without a key the app falls back to a deterministic template
- Rate limits on auth and CRUD routes

## Stack

Next.js (App Router) + Drizzle ORM on libSQL/Turso. Sessions are signed with
`AUTH_SECRET`; the app validates its whole environment contract at boot and
fails fast naming any missing required variable.

## Getting started

1. Install dependencies: `npm install`
2. Copy `.env.example` to `.env` and fill in the values:
   - `DATABASE_URL` (`file:./local.db` locally; remote Turso URLs also need
     `DATABASE_AUTH_TOKEN`)
   - `AUTH_SECRET`, at least 32 chars (`openssl rand -hex 32`)
   - `CRON_SECRET`, at least 16 chars, for the cron check endpoint
   - Optional: `OPENROUTER_API_KEY`, `LLM_BASE_URL`, `LLM_MODEL` for LLM
     incident summaries
3. Run `npm run db:migrate`
4. `npm run dev`

## Scripts

- `npm run dev`, `npm run build`, `npm run start`
- `npm test`: vitest suite
- `npm run lint`, `npm run typecheck`
- `npm run db:generate`, `npm run db:migrate`

## Live

Production runs at https://statusdawg.vercel.app
