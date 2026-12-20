# Development guide

How to run, test and configure Andersend locally. The overview is in the [README](../README.md);
the conventions every change follows are in [AGENTS.md](../AGENTS.md).

## Local setup

```bash
cp apps/api/.dev.vars.example apps/api/.dev.vars
cp apps/dashboard/.env.example apps/dashboard/.env   # optional, defaults already match

pnpm setup:local   # installs deps, applies D1 migrations, seeds local data
pnpm dev           # runs the API (8787), dashboard (5173), and landing page (4200) together
```

Open http://localhost:5173. The dashboard is pre-populated with a week of seeded emails across the
three built-in templates so every page has something to show immediately. Open
http://localhost:4200 for the marketing landing page that explains the project.

## Environment variables

| Variable                      | Where                                 | Purpose                                                                                                                                                         |
| ----------------------------- | ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ANDERSEND_API_KEY`           | `apps/api/.dev.vars`                  | Bearer token accepted by `/v1/*` routes locally. Defaults to `and_dev_local`.                                                                                   |
| `EMAIL_PROVIDER`              | `apps/api/wrangler.jsonc` (`vars`)    | `mock` (default) or `cloudflare`.                                                                                                                               |
| `ENVIRONMENT`                 | `apps/api/wrangler.jsonc` (`vars`)    | `local` in this iteration.                                                                                                                                      |
| `IDEMPOTENCY_FINGERPRINT_KEY` | Worker secret (`wrangler secret put`) | HMAC key (≥ 16 chars) for idempotency request fingerprints. Required in production for requests that send `Idempotency-Key`; local/test use a built-in dev key. |
| `VITE_API_BASE_URL`           | `apps/dashboard/.env`                 | Overrides the API origin the dashboard talks to. Defaults to `http://localhost:8787`.                                                                           |
| `VITE_ANDERSEND_API_KEY`      | `apps/dashboard/.env`                 | Overrides the dev API key the dashboard sends. Defaults to `and_dev_local`.                                                                                     |

Secrets are never committed: `.dev.vars` and `.env` are gitignored, and only `.env.example` /
`.dev.vars.example` are tracked.

## Database

D1 migrations live in `packages/database/migrations` and are applied from `apps/api` (where
`wrangler.jsonc` points `migrations_dir` at that folder):

```bash
pnpm db:migrate:local
pnpm db:seed:local
```

Seeding always clears and rebuilds the tables (`projects`, `api_keys`, `templates`, `emails`,
`email_events`, `email_dispatches`), so it's safe to re-run at any time. It seeds one project (`Andersseen Personal`),
one development API key display row, the three built-in templates, and roughly twenty emails
spread across the last seven days with a realistic mix of `delivered`/`failed` statuses.

## Tests

```bash
pnpm test        # contracts, database, email-core, email-templates, sdk, api, dashboard
pnpm test:e2e    # Playwright: send an email end-to-end through the mock provider
```

- `packages/contracts`, `packages/email-core`, `packages/email-templates`, `packages/sdk`: plain
  Vitest unit tests (validation, rendering, HTML escaping, idempotent processing, provider
  success/failure, SDK request shaping).
- `apps/api`: `@cloudflare/vitest-pool-workers` integration tests running against a real
  (Miniflare-simulated) D1 database — health, auth, send/list/get, idempotency replay, template
  preview, validation errors, and queue consumer processing (success, failure, and
  already-processed idempotent skip).
- `apps/dashboard`: Angular Testing Library — overview statistics rendering, the email status
  badge, send-email form validation, and successful form submission.
- `e2e/`: one Playwright flow — send an email from the dashboard, confirm it appears in the emails
  list, open its details page, and confirm the status reaches `Delivered` with a full event
  timeline (`queued` → `processing` → `delivered`).

## Package compatibility notes

- Angular is pinned to `^21.2.0`. The landing page's libraries (Volt UI 1.8, Angular Movement 1.7,
  Lumen Icons) also accept Angular 22, but the dashboard still uses Volt UI 0.7, Angular Movement
  0.5 and `quartz-headless` 0.0.3, whose peer ranges stop at Angular 21. Upgrade those first.
- `@cloudflare/vitest-pool-workers@0.19.0` ships a new `cloudflareTest()` Vitest plugin (replacing
  the older `defineWorkersConfig` API) and requires Vitest `^4.x`, so the whole monorepo uses
  Vitest 4 for consistency.
- Cloudflare's Email Service now sends via a plain JSON `env.EMAIL.send({...})` call; the legacy
  `EmailMessage`/`mimetext` MIME-construction path is only needed for advanced cases and was not
  used here.
