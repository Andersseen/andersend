# Architecture

## Overview

```mermaid
flowchart LR
  Project[Personal project] --> API[Hono API Worker]
  Owner -->|Cloudflare Access| Dashboard[Dashboard Worker]
  Dashboard -->|server-side key| API
  API --> D1[(Cloudflare D1)]
  API --> Queue[Cloudflare Queue]
  Queue --> Consumer[Email consumer]
  Consumer --> Provider[Email provider]
  Provider --> Cloudflare[Cloudflare Email Service]
  Consumer --> D1
```

Locally, `Project` and the dashboard Worker both call the same Hono Worker (`localhost:8787`), which is
itself the queue consumer (one Worker script exports both `fetch` and `queue`). `Provider` is the
`MockEmailProvider` by default; `CloudflareEmailProvider` is implemented and selectable but unused
locally.

## Monorepo structure

```text
apps/
  dashboard/    Analog (Angular 21, zoneless) static SPA — Vite build, no SSR
  api/          Hono Cloudflare Worker — ES modules format, `fetch` + `queue` exports
packages/
  contracts/         Zod schemas + inferred types — the single source of truth for API shapes
  database/          D1 migrations, repositories (typed query functions), seed data generator
  email-core/         Provider interface, template rendering, status lifecycle, processing service
  email-templates/    Built-in template content (welcome, email-verification, project-notification)
  sdk/                Typed client wrapping the HTTP API, built on `contracts`; published as `@andersseen/andersend`
  typescript-config/  Shared tsconfig bases (library / worker / angular)
  eslint-config/       Shared eslint flat configs (base / worker / angular)
```

Dependency direction is strictly one-way: `apps/*` depend on `packages/*`; packages never depend on
apps. Within packages, `database` depends on `email-core` and `email-templates` only for its seed
generator (`packages/database/src/seed.ts`, exposed via the `@andersseen/database/seed` subpath
export) — the repository/mapper code that the API uses at request time has no such dependency.

## HTTP request flow

1. A request hits the Worker's `fetch` handler (`apps/api/src/index.ts` → `app.ts`).
2. Global middleware runs in order: request ID generation, structured JSON request logging, CORS
   (scoped to the dashboard's local origin), then the global error handler is registered.
3. `/health` is public. Everything under `/v1/*` passes through `authMiddleware`, which resolves a
   Bearer token to a project via `ApiKeyAuthProvider` (see below) and sets `projectId` on the
   request context.
4. Route handlers (`apps/api/src/routes/*.ts`) validate input with Zod (via a small
   `validate()` wrapper around `@hono/zod-validator` that normalizes failures into the shared
   `ApiError` envelope), then call `packages/database` repository functions — no raw SQL and no
   business logic lives in the route handlers themselves.
5. `POST /v1/emails` additionally resolves a template (if one was requested), renders it with
   `packages/email-core`'s `renderTemplate`, durably accepts the email (email + `queued` event + dispatch intent in one D1 transaction), and
   then publishes an `EmailJob` (`{ emailId, projectId, requestId }`) to the Cloudflare Queue.
6. Every response follows the shared `contracts` schemas; the dashboard and SDK parse responses
   against those same schemas, so a shape drift fails loudly on both ends instead of silently.

## Queue processing flow

Delivery semantics are **at-least-once publication, at-most-one provider call per ownership
claim**. Andersend never promises exactly-once external delivery (Cloudflare Email Service has no
documented idempotency or "definitely not accepted" signal). Full rationale and failure analysis:
`openspec/changes/archive/2026-12-24-queue-reliability/design.md`.

```mermaid
flowchart TD
  A[POST /v1/emails] -->|one D1 batch: email + queued event + dispatch intent| B[(D1)]
  A -->|best-effort publish| C[Cloudflare Queue]
  CR[cron: dispatcher + reconciler] -->|drain pending intents, bounded + leased| C
  CR -->|expired claim, no send started| B
  CR -->|expired claim, send started| U[delivery_unknown]
  C --> D[queue consumer]
  D -->|atomic claim: queued → processing + token| B
  D -->|claim lost: duplicate / terminal / not due| K[ack, no-op]
  D -->|mark send started| B
  D --> G[provider.send]
  G -->|accepted| H[sent / delivered + event, token-guarded]
  G -->|permanent / configuration| I[failed + event]
  G -->|retryable, attempts left| R[queued + delayed dispatch intent]
  G -->|daily quota spent, under 48 h| R
  G -->|unknown outcome / timeout| U
  H --> J[ack]
  I --> J
  R --> J
  U --> J
```

**Durable acceptance.** `acceptEmail` writes the email, its `queued` event and an
`email_dispatches` row (the transactional outbox) in one D1 `batch()` (= one SQLite transaction).
HTTP 202 means exactly that: durably accepted for asynchronous processing — not provider acceptance,
not inbox delivery. Publishing to the queue cannot be part of that transaction, so the Worker
publishes right after and marks the intent `dispatched`; if it fails or dies, the intent stays
`pending` and the cron-triggered dispatcher publishes it (≤ 25 per run, 60 s leases so concurrent
runs never share a row, exponential backoff, 8 attempts, then the intent is `exhausted` and the
never-sent email `failed` with `dispatch_exhausted`). A crash between publishing and marking
re-publishes later: duplicate queue messages are expected and harmless.

**Idempotency.** `(project_id, idempotency_key)` is a unique index and the only arbiter, so
concurrent requests converge on one email; the loser re-reads and returns the original id. A keyed
HMAC fingerprint of the logical request (effective sender, recipient sets, subject/bodies, or
template slug + variables — never rendered output or template content) turns a reused key with a
different request into `409 conflict`. Replays never re-render or re-queue. Rows from before the
migration have no fingerprint and are treated as replays.

**Atomic claims.** The consumer (`apps/api/src/queue.ts`) is a thin adapter around email-core's
`processEmailJob`. `claim` is one conditional `UPDATE … RETURNING` that moves a due `queued` email
of that project to `processing` with an ownership token and 5-minute lease. A durable
`send_started_at` marker is written **before** the provider call. Every outcome write is a batch of
`[conditional event INSERT, token-guarded UPDATE]`, so a stale owner changes nothing and events
cannot duplicate. Outcome persistence is separate from the provider call: if the write fails
after the provider accepted, nothing is reinterpreted as a failure and nothing is resent — the
claim expires into `delivery_unknown`.

**Retries.** Provider errors carry a classification (`permanent`, `configuration`, `retryable`,
`quota`, `unknown`). Only confirmed-retryable rejections are replayed (≤ 3 provider calls, 30 s/60 s
backoff) — durably, via a delayed outbox row; the current message is acked. When the provider's daily
quota is spent the message waits in the same way, one hour at a time, for up to 48 hours and never
past its deadline; a wait gives back its claim and its send attempt, so it uses up no budget.
`message.retry()` is reserved for storage errors before any send started, so queue-level and application-level retries
never multiply. No Dead Letter Queue is needed: recovery is state-based (a message dropped by Queues
leaves a `queued` email that the reconciler re-publishes).

**Recovery by failure boundary** (cron every minute, bounded batches):

| Boundary                                | Recovery                                                                               |
| --------------------------------------- | -------------------------------------------------------------------------------------- |
| Before the claim                        | Queue retry, or reconciler re-publishes a stale `queued` email (≤ 5 intents per email) |
| Claimed, no send started                | Lease expiry → `queued` + new intent (≤ 10 claims, then `failed`)                      |
| During the provider call                | Lease expiry → `delivery_unknown`; **never** auto-resent                               |
| Provider accepted, outcome write failed | Lease expiry → `delivery_unknown`; the provider id is in the log line for the operator |
| Status written, ack failed              | Redelivery finds a terminal status → no-op                                             |

Operators inspect and resolve with `pnpm queue:recovery` (see the runbook); there is no public
admin endpoint. Local Cloudflare Queues and the cron-less `scheduled` handler are exercised in tests
with Miniflare; `wrangler dev` runs producer and consumer together.

## Database entities

| Table              | Purpose                                                                                                                                                                                                   |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `projects`         | Single row today (`andersseen-personal`); every other table scopes to a `project_id` so teams/multi-tenancy can be added later without a migration.                                                       |
| `api_keys`         | Stores only a `prefix` (for display) and `key_hash` (SHA-256) — never a plaintext key. Seeded with one row representing the local dev key; not yet used for authentication (see below).                   |
| `templates`        | `subject`/`html`/`text` contain `{{variableName}}` placeholders; `variables` stores example values for previews and form placeholders; they are never used in a send.                                     |
| `emails`           | One row per send. Array/object fields (`to_addresses`, `variables`, ...) are stored as JSON strings and (de)serialized in `packages/database/src/mappers.ts`. `status` follows the lifecycle below.       |
| `email_events`     | Append-only audit trail per email (`queued`, `processing`, `retry_scheduled`, `sent`/`delivered`/`failed`/`delivery_unknown`), rendered as the timeline on the email details page.                        |
| `email_dispatches` | Transactional outbox: one row per intent to publish an email's queue job (`pending` → `dispatched`/`exhausted`), with attempts, lease, and sanitised last error code. Never selected by any API response. |

Migration 0010 adds `email_deliveries`: one row per recipient with what their server did, by place in
the email and never by address. `apps/api/src/delivery-queue.ts` writes it from Cloudflare's events,
in its own queue, so it cannot delay or stop sending. The rules do not depend on the order of the
events and make a repeated one change nothing. `status` does not change with them.

Migration 0011 adds `templates.design`: the blocks a template was built from. On every save the API
generates `html` and `text` from it (`packages/email-core/src/design-renderer.ts`), and sending only
uses those. A template with a design rejects hand-written bodies until `design: null` removes it.

Email status lifecycle (`packages/contracts/src/email-status.ts`):

```text
queued ⇄ processing → sent → delivered
  ↓          ↓ ↘ failed        ↘ failed
failed       ↓
        delivery_unknown → (operator only) sent | failed | queued
```

`processing → queued` happens only for a bounded retry after a confirmed-retryable rejection, a
wait for the daily quota or the release of a claim that never started sending. `delivery_unknown` means the provider outcome could
not be confirmed; it is left only by explicit operator resolution. `emails` also holds internal
recovery columns (`processing_token`, `lease_expires_at`, `claim_count`, `send_attempts`,
`send_started_at`, `next_attempt_at`, `request_fingerprint`, `request_id`) that no API response exposes.
`canTransitionEmailStatus` encodes the allowed edges; terminal statuses (`delivered`, `failed`)
are never left.

## Provider abstraction

```ts
interface EmailProvider {
  send(message: RenderedEmail): Promise<EmailProviderResult>;
}
```

- `MockEmailProvider` (default, `EMAIL_PROVIDER=mock`): resolves instantly with a fake
  `mock_<uuid>` message ID, and deterministically throws for any send where `fail@example.com`
  appears in `to`/`cc`/`bcc` — the one lever the dashboard/SDK/tests use to exercise the failed
  path without any external dependency.
- `CloudflareEmailProvider` (`EMAIL_PROVIDER=cloudflare`): calls the `send_email` Workers binding
  (`env.EMAIL.send({...})`) directly with JSON — Cloudflare's current recommended API, not the
  legacy MIME/`EmailMessage` path. Prepared and wired into `wrangler.jsonc`, but not exercised
  locally since it requires a real onboarded sending domain.

Both are selected by `apps/api/src/lib/provider-factory.ts` purely from `env.EMAIL_PROVIDER`, so
switching providers never touches route or queue-processing code.

## Authentication abstraction

```ts
interface ApiKeyAuthProvider {
  authenticate(rawKey: string, env: Env): Promise<AuthResult | null>;
}
```

`DevApiKeyAuthProvider` (`apps/api/src/lib/auth-provider.ts`) is the only implementation today: it
compares the Bearer token against `env.ANDERSEND_API_KEY` and resolves the single seeded project.
The `api_keys` table and its repository functions (`hashApiKey`, `listApiKeys`,
`getActiveApiKeyByPrefix`, `touchApiKeyLastUsed`) already exist so a future
`DbApiKeyAuthProvider` — hashing the incoming key and looking it up in D1 — can replace this
without touching `authMiddleware` or any route.

## Dashboard / API separation

The dashboard never talks to D1 or constructs SQL, and the browser never holds an API key.

```text
browser (Angular) --same origin /bff--> dashboard Worker --operator key--> API
```

- `apps/dashboard/worker` authenticates every request (assets included) with a Cloudflare Access JWT
  and an owner allow-list, then serves assets or one of the operations listed in `worker/routes.ts`.
  Responses are re-validated with `@andersseen/contracts`, which drops unknown fields.
- `apps/dashboard/src/app/core/dashboard-api.ts` is the browser's credential-free adapter. The SDK is
  deliberately not used in the browser: it requires a key.
- In development the same handler runs inside the Vite server in local mode.

See [dashboard access](docs/dashboard-access.md). The one place a package is used directly by the UI
is `@andersseen/email-core`'s template renderer, for the in-browser template preview.

Responsibility split for the dashboard's UI ecosystem:

- **Volt UI** (`@voltui/components`) — every discrete styled control: buttons, cards, inputs,
  selects, badges, tabs, dialogs/drawers, tables, pagination, form fields.
- **Quartz Headless** (`quartz-headless`) — orchestration Volt doesn't own: the toast queue
  (`ToastService`, rendered through Volt's own `<volt-toast>` parts so the styling still comes from
  Volt), advanced tooltips, overlay positioning.
- **Angular Movement** (`angular-movement`) — entrance/stagger animations on lists and stat tiles
  (`moveEnter`, `moveStagger`); disabled globally when `prefers-reduced-motion: reduce` matches.
- **Lumen Icons** (`lumen-icons`) — the only icon source used anywhere in the dashboard.

## Production architecture

`apps/api` has a `production` Wrangler environment (`docs/deployment.md` "Production deployment (API)" has
the exact commands):

- One Worker (`andersend-api-production`) on the custom domain `api.mail.andersseen.dev`, bound to
  a real D1 database, the `andersend-emails` Queue, and the `send_email` binding with
  `EMAIL_PROVIDER=cloudflare` (successful hand-off → status `sent`; no delivery webhooks yet).
- Authentication is database-backed only (`and_<id8>_<secret>` keys, minted with
  `pnpm api-key:create --remote`); the env dev key and the seeded `and_dev_` key are refused, and
  `/v1/dev/*` returns 404.
- Callers are other projects' servers (e.g. a contact-form endpoint). The deployed dashboard is
  a server-side caller too, through its Worker, once the owner configures it.
- Everything else — contracts, the queue-processing logic, the provider abstraction, the schema —
  was already production-shaped; deployment was a configuration change, not a rewrite.

## Authorization, sensitive data and retention (`security-sensitive-data`)

- **Scopes**: `api_keys.scopes` (JSON, migration 0008) is parsed fail-closed
  (`packages/contracts/src/scopes.ts`: NULL → sender preset, corrupt → none, unknown dropped).
  `authMiddleware` puts `{projectId, keyId, scopes}` on the context; each route is wrapped by
  `requireScope()` (`apps/api/src/middleware/authorize.ts`) and a test fails if a route lacks a guard.
  Project and scopes never come from the request.
- **Read contracts**: list/detail return metadata only (`contentState: stored | sensitive | purged`,
  `expiresAt`); `/status` is a minimal projection; `/content` is the only body path and filters
  sensitive/purged rows in SQL. Event payloads pass an allow-list.
- **Expiry**: `emails.expires_at` is enforced by the guarded claim, the guarded send marker (SQL),
  retry scheduling, the `expireDueEmails` maintenance step, stale-claim reconciliation, re-dispatch
  exclusion and the operator resend guard. Clocks are injectable.
- **Erase on settle**: the settling D1 batch also nulls body/variables for sensitive emails and
  records a `content_purged` event, so there is no window where a settled sensitive message keeps
  content.
- **Retention**: `packages/database/src/repositories/retention.ts`, run at the end of the scheduled
  handler after reconcile → expire → redispatch → dispatch; guarded `[event INSERT…SELECT, UPDATE]`
  batches over partial indexes (`idx_emails_content_retention`, `idx_emails_recipient_retention`,
  `idx_emails_sensitive_stored`, `idx_emails_expiring`).
- **Errors/logs**: the global handler logs only error name/code; validation failures return only
  path/code/message; malformed JSON is a 4xx, not a 500.

## Sending limits (`first-consumer-readiness`)

- **Table** `send_allowance_counters(scope, bucket, window_start, count, max_count)` with
  `CHECK (count <= max_count)` (migration 0009). Scopes are `key:<api key id>` / `project:<id>`.
  An increment is a single upsert; going over the limit violates the CHECK and aborts the statement
  or, inside a D1 batch, the whole transaction. D1 serialises writers, so there is no read-then-write
  gap and parallel requests cannot overshoot.
- **Request limit** (`req-minute`, per key): `POST /v1/emails` runs `requireScope` →
  `enforceRequestLimit` → body validation. A counter-store error answers 503 (fail closed).
- **Accepted-email allowance** (`email-hour`, `email-day` per key, `email-day` per project):
  `acceptanceAllowances()` statements are prepended to `acceptEmail`'s batch, so the email, its
  event, its outbox row and the counters commit or roll back together. A failed batch is
  classified by re-reading the counters (exhausted → 429, otherwise the original error). Replays and
  idempotency conflicts are answered earlier and consume no email allowance.
- **Config**: `SEND_LIMIT_*` vars (finite defaults on missing/invalid values), per-key override
  columns `api_keys.limit_*` (`pnpm api-key:limits`); resolved in `apps/api/src/lib/send-limits.ts`.
- **Cleanup**: the scheduled pass deletes counter rows older than two days in bounded batches.
- **Not** Cloudflare's Workers Rate Limiting binding: that one is approximate and per location, with
  10 s/60 s periods only.
- **Real-stack test**: `apps/api/integration/` installs the packed SDK into an isolated consumer and
  drives a real `wrangler dev` Worker (local D1, Queue, mock provider).
