# AGENTS.md

This is the single source of truth for how AI coding agents (Claude Code, Codex, Cursor, and any
other tool that reads `AGENTS.md` or is pointed at it) should work in this repository. Tool-specific
files (e.g. `CLAUDE.md`) are thin pointers here — edit this file, not those.

## What this is

Andersend is a personal transactional email platform (Resend-like), built for a single developer's
own projects — no billing, multi-tenancy, or public signup in this iteration. It's a pnpm/Turborepo
monorepo: a Hono API on Cloudflare Workers, an Analog (Angular) dashboard, an Analog marketing
landing page, and shared packages for contracts/database/email logic/SDK.

**Read `README.md`, `ARCHITECTURE.md`, and `context.md` before making non-trivial changes.**
`ARCHITECTURE.md` has the request/queue flow diagrams and entity/status-lifecycle details;
`context.md` records _why_ things are built the way they are (deliberate omissions, rejected
alternatives) — check it before "fixing" something that looks incomplete, since it may be
intentionally out of scope for this iteration. `STATE.md` has what's currently in flight and what
just landed; `ROADMAP.md` has the longer-term direction — read both to orient at the start of a
session.

## Spec-driven changes with OpenSpec

Non-trivial changes go through [OpenSpec](https://github.com/Fission-AI/OpenSpec)
(`openspec/`), not straight to code:

```text
/opsx:explore              # optional: think through an unclear problem before scoping it
/opsx:propose <change-id>  # writes openspec/changes/<change-id>/ — proposal, delta specs, tasks
/opsx:apply                # implement the change's tasks
/opsx:archive              # merge the delta into openspec/specs/ and archive the change
```

This is **delta-first, brownfield-first**: don't back-fill specs for existing untouched code, and
don't write a change proposal for trivial fixes (typos, small bug fixes, dependency bumps). Use it
for anything that changes a route contract, a database shape, a status lifecycle, or adds a new
capability — the kind of change this repo's `context.md` would otherwise need a new paragraph for.
`openspec/config.yaml`'s `context:` block points back at this file; keep that pointer instead of
duplicating conventions there.

## Commands

Run from the repo root unless noted. Turborepo fans these out to every workspace package; add
`--filter=@andersseen/<name>` to target one (e.g. `--filter=@andersseen/api`).

```bash
pnpm dev                 # API (8787) + dashboard (5173) + landing page (4200) together
pnpm dev:api             # API only
pnpm dev:dashboard       # dashboard only
pnpm dev:web             # website only (landing page and /docs)

pnpm build               # production build of every app/package
pnpm lint                # ESLint across the monorepo
pnpm typecheck           # tsc --noEmit across the monorepo
pnpm test                # Vitest across every package/app (contracts, database, email-core,
                          # email-templates, sdk, api, dashboard)
pnpm test:e2e            # Playwright in three browsers, with axe and overflow checks (auto-starts servers; run `pnpm build` first)
pnpm --filter @andersseen/dashboard test:integration  # dashboard Worker -> real local API

pnpm setup:local         # install + db:migrate:local + db:seed:local (first-time / reset setup)
pnpm db:migrate:local    # apply D1 migrations locally
pnpm db:seed:local       # wipe + reseed local D1 data (also POST /v1/dev/reset at runtime)

pnpm deploy:dashboard    # build + wrangler deploy for apps/dashboard (Cloudflare Worker)
pnpm deploy:web          # build + wrangler pages deploy for apps/web (Cloudflare Pages)
pnpm deploy:api          # wrangler deploy --env production for apps/api (manual, not in CI)
pnpm api:status          # which commit and migrations production has (read only)
pnpm db:migrate:remote   # apply D1 migrations to the production database
pnpm api-key:create --name <consumer> [--remote]   # mint an API key; prints it once
pnpm email:smoke --to <addr> [--api-url <url> --allow-production-send]   # one-send smoke test; REAL email when non-local
pnpm api-key:scopes list|set --name <key> --preset sender|reader|admin [--remote] [--apply]   # re-scope keys; dry run unless --apply
pnpm api-key:limits list|set --project <slug> [--name <key> --emails-per-hour N ...] [--remote] [--apply]   # per-key sending limits; dry run unless --apply
pnpm api-key:revoke --project <slug> --name <key> [--remote] [--apply]   # revoke one key; dry run unless --apply
pnpm --filter @andersseen/api test:integration   # packed SDK tarball -> real local API (wrangler dev), D1, queue, mock provider
pnpm queue:recovery retention --project <slug> [--remote]   # dry-run retention report
pnpm queue:recovery inspect --project <slug> [--remote]   # read-only report of stuck/ambiguous emails
pnpm queue:recovery resolve --project <slug> --email <id> --outcome sent|failed|resend [--apply]   # dry-run unless --apply

pnpm format              # prettier --write across ts/tsx/md/json (printWidth 100)
pnpm format:check        # prettier --check; run in CI before lint
```

**Single test file** — Vitest workspaces don't take a root-level path filter, so `cd` into the
package first:

```bash
cd apps/api && pnpm test -- emails.test          # or any substring of the file name
cd packages/email-core && pnpm test -- template-renderer
```

`apps/api` tests run under `@cloudflare/vitest-pool-workers` against a Miniflare-simulated D1
instance (migrations applied via `apps/api/test/apply-migrations.ts`), so they're integration
tests, not pure unit tests — expect them to be slower and to need the workspace's `wrangler.jsonc`.

Node.js 22+ and pnpm via Corepack (`corepack enable`) are required. Package manager is pinned:
`pnpm@9.15.0`.

## Architecture

### Dependency direction

`apps/*` depend on `packages/*`; packages never depend on apps. Within packages, `database`
depends on `email-core` + `email-templates` _only_ for its seed generator
(`packages/database/src/seed.ts`) — the repository/mapper code the API uses at request time has no
such dependency.

```text
apps/
  api/          Hono Cloudflare Worker — exports both `fetch` and `queue` from one script
  dashboard/    Analog (Angular 21, zoneless, signals) SPA + auth Worker (worker/) — the browser only calls /bff
  web/          Analog static marketing page — no API calls, no SDK dependency
packages/
  contracts/         Zod schemas + inferred types — single source of truth for every API shape
  database/           D1 migrations, repositories (typed query functions), mappers, seed data
  email-core/         Provider interface, template rendering, status lifecycle, processing service
  email-templates/    Built-in template content (welcome, email-verification, project-notification)
  sdk/                Typed fetch client wrapping the HTTP API, built on `contracts`; the only publishable
                      package (`@andersseen/andersend`, ESM build + generated manifest — see `docs/sdk-release.md`)
  typescript-config/  Shared tsconfig bases (library / worker / angular)
  eslint-config/      Shared eslint flat configs (base / worker / angular)
```

### Request flow (`apps/api`)

1. `fetch` handler (`apps/api/src/index.ts` → `app.ts`) runs global middleware in order: request
   ID, structured JSON logging, CORS, then registers the global error handler.
2. `/health` is public; everything under `/v1/*` goes through `authMiddleware`
   (`apps/api/src/middleware/auth.ts`), which resolves a Bearer token to a project via an
   `ApiKeyAuthProvider` and sets `projectId` on the context.
3. Route handlers (`apps/api/src/routes/*.ts`) validate input with Zod (a `validate()` wrapper
   around `@hono/zod-validator` that normalizes failures into the shared `ApiError` envelope), then
   call `packages/database` repository functions directly — **no raw SQL and no business logic in
   route handlers**.
4. `POST /v1/emails` additionally validates `Idempotency-Key`, resolves a template, renders it via
   `email-core`'s `renderTemplate`, and durably accepts the email (`acceptEmail`: email + event +
   outbox row in one D1 batch) before publishing an `EmailJob` to the Cloudflare Queue.
5. Every response is validated against the shared `contracts` schemas on both ends (API and
   dashboard/SDK), so a shape drift fails loudly instead of silently.

### Queue processing

The consumer (`apps/api/src/queue.ts`) is a thin adapter — it validates the message, builds an
`EmailProcessingStore` (D1, project-scoped) and an `EmailProvider`, then delegates all lifecycle
logic to `email-core`'s `processEmailJob`. That function takes an **atomic ownership claim**
(`queued → processing` with a token and lease), persists a "send started" marker, makes at most one
provider call, and records the outcome through token-guarded writes. Every outcome acks; only a
storage error _before_ a send started calls `message.retry()`. Retries of confirmed-retryable
provider rejections go through the outbox, never `message.retry()`. A cron-triggered
`scheduled()` handler (`apps/api/src/lib/dispatcher.ts`) drains pending outbox rows and reconciles
stale claims. Rules to keep: never add a status write that is not conditional on the claim token;
never auto-resend an `unknown` provider outcome; never put recipients/subjects/bodies in logs or
diagnostics. Local Cloudflare Queues run in-process via Miniflare (bundled with Wrangler), so
`wrangler dev` runs producer and consumer together with no extra setup. See
`openspec/changes/archive/2026-12-24-queue-reliability/design.md`.

Email status lifecycle (`packages/contracts/src/email-status.ts`, enforced by
`canTransitionEmailStatus`):

```text
queued ⇄ processing → sent → delivered
  ↓          ↓ ↘ failed        ↘ failed
failed       ↓
        delivery_unknown   (left only by explicit operator resolution)
```

What happened after `sent` is not a status: it is `delivery`, one result per recipient, written only by
`apps/api/src/delivery-queue.ts` from Cloudflare's events. An event is matched by provider message id
and nothing else; never match by address and time, and never store or log its address, subject or
server reply.

### Provider and auth abstractions

Both are swapped purely via environment/config — never touch route or queue code to change them:

- `EmailProvider` (`packages/email-core/src/provider.ts`): `MockEmailProvider` (default) fails
  deterministically when `fail@example.com` appears in `to`/`cc`/`bcc` (used by tests/seed data to
  exercise the failure path); `CloudflareEmailProvider` calls the `env.EMAIL.send()` binding.
  Selected by `apps/api/src/lib/provider-factory.ts` from `EMAIL_PROVIDER`, validated by
  `apps/api/src/lib/config.ts` (fail-closed: no mock fallback, mock rejected in production;
  `ALLOWED_SENDERS` restricts `from`). See `docs/production-runbook.md`.
- `ApiKeyAuthProvider` (`apps/api/src/lib/auth-provider.ts`): `CompositeApiKeyAuthProvider` tries
  `DatabaseApiKeyAuthProvider` first (keys look like `and_<id8>_<secret>`; looked up by prefix,
  SHA-256 compared in constant time, revoked keys excluded, `last_used_at` touched via
  `waitUntil`), then — **outside production only** — `DevApiKeyAuthProvider`, which compares the
  token to `env.ANDERSEND_API_KEY`. Production also refuses the seeded `and_dev_` prefix. Keys are
  minted with `apps/api/scripts/create-api-key.ts`, never over HTTP yet.

### Dashboard

The dashboard never talks to D1 or builds SQL, and browser code never holds an API key. Pages call
`ApiClientService`, whose credential-free adapter (`app/core/dashboard-api.ts`) talks to the
dashboard's own Worker (`apps/dashboard/worker`). That Worker verifies Cloudflare Access on every
request and only performs the operations listed in `worker/routes.ts`; a new page feature needs a
line there and tests. Never add a `VITE_*` value, a passthrough route or an authentication bypass.
See `docs/dashboard-access.md`. No hardcoded arrays stand in for API data. The template editor
imports `renderTemplate` from `email-core` for a live, unsaved-edit preview.

UI ecosystem responsibility split — keep this consistent when adding UI:

- **Volt UI** (`@voltui/components`) — every discrete styled control (buttons, cards, inputs,
  selects, badges, tabs, dialogs/drawers, tables, pagination, form fields).
- **Quartz Headless** (`quartz-headless`) — orchestration Volt doesn't own: toast queue
  (rendered through Volt's `<volt-toast>`), advanced tooltips, overlay positioning.
- **Angular Movement** (`angular-movement`) — entrance/stagger animations, disabled globally under
  `prefers-reduced-motion: reduce`.
- **Lumen Icons** (`lumen-icons`) — the only icon source in the dashboard.

Angular is pinned to `^21.2.0` (not 22.x) because Volt UI/Quartz/Angular Movement/Lumen Icons all
declare `^21.x` peer ranges — don't bump Angular without checking those peers first.

### Database

D1 migrations live in `packages/database/migrations` but are applied _from_ `apps/api` (its
`wrangler.jsonc` points `migrations_dir` there). Seven tables, all scoped by `project_id` (counters by key/project id):
`projects`, `api_keys` (stores only `prefix` + SHA-256 `key_hash`, never plaintext), `templates`,
`emails` (JSON-string array/object fields, (de)serialized in `packages/database/src/mappers.ts`),
`email_events` (append-only audit trail per email), `email_dispatches` (transactional outbox),
`send_allowance_counters` (strict sending-limit windows, migration 0009; consumed atomically with
acceptance — see `openspec/changes/first-consumer-readiness/design.md`).

## Conventions worth knowing

- TypeScript strict mode everywhere; shared tsconfig bases in `packages/typescript-config`.
- ESLint flat configs shared via `packages/eslint-config` (`base`/`worker`/`angular` variants) —
  don't hand-roll a new eslint config per package.
- `deploy` scripts are plain `wrangler deploy` (`apps/dashboard`) or `wrangler pages deploy`
  (`apps/web`, which deploys to Cloudflare Pages instead of Workers — see `context.md`); build
  happens via Turborepo's `dependsOn: ["build"]` for the `deploy` task. Invoke via
  `turbo run deploy` or `pnpm run deploy`, not bare `pnpm --filter <pkg> deploy`, since that hits
  pnpm's own built-in `deploy` subcommand instead of the workspace script.
- The website's documentation is written in `apps/web/src/authoring/docs`; the pages in
  `apps/web/src/content/docs` are generated from it (`pnpm --filter @andersseen/web docs:generate`)
  and `pnpm test` fails when they are out of date. The landing page and `/docs` are two
  applications in one build, so the landing page never downloads the documentation.
- Template interpolation is a deliberately simple `{{variableName}}` regex substitution with
  per-variable HTML escaping (`packages/email-core/src/template-renderer.ts`) — not a general
  template engine; don't extend it into one.
- Secrets are gitignored; only `.env.example` / `.dev.vars.example` are tracked. Copy them per the
  development guide (`docs/development.md`) before running anything locally.
- `apps/api` deploys manually via its `production` Wrangler environment (`pnpm deploy:api`); it is
  intentionally not wired into CI deploys until a first manual deploy is proven — check
  `context.md` and the "Production deployment (API)" section of `docs/deployment.md` before adding a job.

## Keeping the docs honest

- After a change that affects commands, architecture, or conventions: update this file, not a copy
  of it.
- After a session that moves the project forward in a way future sessions need to know about:
  update `STATE.md`.
- After a change that shifts what's next or what's out of scope: check whether `ROADMAP.md` needs
  updating too.

## Security conventions

- Every `/v1` route must be wrapped with `requireScope(...)`; never read permissions or project from
  the request. Never return email bodies from list/detail endpoints; body access is
  `/:id/content` only and never for `sensitive` messages.
- Never log request bodies, provider messages or raw exception messages (`safeErrorName/Code`).
- Anything that settles an email must also scrub sensitive content in the same D1 batch.
- Never run destructive retention or key changes against production without owner authorization.
- Sending limits are strict and fail closed: never add a limiter "off" switch, never read-then-write
  a counter (use the CHECK-guarded upsert), never put raw keys/addresses/content in counter rows,
  and never let a replay consume the accepted-email allowance. Cloudflare's Rate Limiting binding is
  approximate and per location: it is not a quota and must not be described as one.
