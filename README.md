# Andersend

Andersend is a personal transactional email platform, inspired by Resend, built exclusively for
Andrii's own projects. It provides a typed API, a queue-backed sending pipeline, a polished
dashboard, and an SDK, all running locally today with a clear path to Cloudflare Workers.

This iteration is a **local-first foundation**, not a production SaaS. There is intentionally no
billing, authentication beyond a single API key, multi-tenancy, or public registration — see
[context.md](./context.md) for the full list of deliberate omissions.

## Stack

- **Monorepo:** pnpm workspaces + Turborepo, Node.js 22+, TypeScript (strict mode)
- **Dashboard:** [Analog](https://analogjs.org/) (static Angular 21, zoneless, standalone
  components, signals), Tailwind CSS 4
- **API:** [Hono](https://hono.dev/) on Cloudflare Workers (ES modules), Cloudflare D1, Cloudflare
  Queues, Cloudflare Email Service adapter
- **Validation:** Zod, shared via `@andersseen/contracts`
- **UI ecosystem:** Volt UI (`@voltui/components`), Quartz Headless (`quartz-headless`), Angular
  Movement (`angular-movement`), Lumen Icons (`lumen-icons`)
- **Testing:** Vitest, `@cloudflare/vitest-pool-workers`, Angular Testing Library, Playwright

## Repository structure

```text
apps/
  web/                Analog marketing landing page (static SPA)
  dashboard/          Analog dashboard (static SPA)
  api/                Hono Cloudflare Worker (HTTP API + queue consumer)
packages/
  contracts/          Shared Zod schemas and types
  database/           D1 migrations, seed data, repositories
  email-core/         Provider-independent email logic (rendering, lifecycle, providers)
  email-templates/    Built-in templates (welcome, email-verification, project-notification)
  sdk/                Typed client (`@andersseen/andersend`, not yet on npm) used by the dashboard and external projects
  typescript-config/  Shared tsconfig bases
  eslint-config/       Shared eslint configs
e2e/                  Playwright smoke test
```

See [ARCHITECTURE.md](./ARCHITECTURE.md) for request/queue flow diagrams and entity details.

## Requirements

- Node.js 22+
- pnpm (managed via Corepack — run `corepack enable` once if you haven't)

## Installation

```bash
git clone <this repo>
cd andersend
pnpm install
```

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

## Commands

| Command                 | Description                                                                                         |
| ----------------------- | --------------------------------------------------------------------------------------------------- |
| `pnpm dev`              | Run the API, dashboard, and landing page together via Turborepo                                     |
| `pnpm dev:api`          | Run only the API (`:8787`)                                                                          |
| `pnpm dev:dashboard`    | Run only the dashboard (`:5173`)                                                                    |
| `pnpm dev:web`          | Run only the landing page (`:4200`)                                                                 |
| `pnpm build`            | Production build of every app/package                                                               |
| `pnpm lint`             | ESLint across the monorepo                                                                          |
| `pnpm typecheck`        | TypeScript project checks across the monorepo                                                       |
| `pnpm test`             | Unit/integration tests (Vitest) across the monorepo                                                 |
| `pnpm test:e2e`         | Playwright smoke test (starts both dev servers automatically)                                       |
| `pnpm deploy:dashboard` | Build and deploy the dashboard to Cloudflare Workers                                                |
| `pnpm deploy:web`       | Build and deploy the landing page to Cloudflare Workers                                             |
| `pnpm db:migrate:local` | Apply D1 migrations to the local database                                                           |
| `pnpm db:seed:local`    | Reset and reseed local data (also available at runtime via the dev-only `POST /v1/dev/reset` route) |
| `pnpm setup:local`      | `install` + `db:migrate:local` + `db:seed:local`                                                    |

## Application URLs

| App          | URL                          |
| ------------ | ---------------------------- |
| Landing page | http://localhost:4200        |
| Dashboard    | http://localhost:5173        |
| API          | http://localhost:8787        |
| Health check | http://localhost:8787/health |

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

## Deployment

Both apps are plain static builds (`dist/client`), but deploy to different Cloudflare products:
the dashboard is a Cloudflare Worker with static assets (`apps/dashboard/wrangler.jsonc`) — no
server-side code, just Cloudflare serving the built files with SPA fallback routing. The landing
page deploys to **Cloudflare Pages** instead (`apps/web/wrangler.jsonc`'s `pages_build_output_dir`)
— a deliberate exception for that one app; see `context.md` for why.

**Locally**, once you've run `wrangler login` once:

```bash
pnpm deploy:dashboard   # builds dist/client, then `wrangler deploy` from apps/dashboard
pnpm deploy:web         # builds dist/client, then `wrangler pages deploy` from apps/web
```

The Pages project only needs creating once, before the first deploy (already done for this repo):

```bash
cd apps/web && npx wrangler pages project create andersend-web --production-branch=main
```

**In CI**, `.github/workflows/ci.yml` deploys both independently (`deploy-dashboard` and
`deploy-web` jobs) on every push to `main`, after the shared `build` job passes. Both jobs use
[`cloudflare/wrangler-action`](https://github.com/cloudflare/wrangler-action) and require two
repository secrets, set under the GitHub repo's Settings → Secrets and variables → Actions:

| Secret                  | Where to get it                                                                                                                                             |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CLOUDFLARE_API_TOKEN`  | Cloudflare dashboard → My Profile → API Tokens → a token with **both** "Edit Cloudflare Workers" (dashboard) and "Cloudflare Pages: Edit" (web) permissions |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare dashboard → right sidebar of any domain/Workers overview page                                                                                    |

If either secret is missing or invalid, the deploy jobs fail at the `wrangler-action` step —
lint/typecheck/test/build still run and pass independently on every PR.

The API (`apps/api`) is deployed manually, not from CI yet — see "Production deployment (API)"
below.

## Security and sensitive data

- **Scoped API keys**: each key carries scopes (`sender` / `reader` / `admin` presets); a consumer
  key can send and read status only. Details: `docs/production-runbook.md` "Security & sensitive
  data".
- **Sensitive messages**: `client.send({ ..., sensitive: true, expiresInSeconds })` — content is not
  exposed by any read endpoint, is erased once the message settles, and is never sent after expiry.
- **Retention**: configurable bounded purge (`RETENTION_*`), report-only in production by default.
- Read endpoints return metadata only; body access is `GET /v1/emails/:id/content` with
  `emails:content` (never for sensitive messages). All `/v1` responses are `private, no-store`.

## Sending limits and consumer onboarding

Every consumer key is bounded: a per-key request limit (per minute), a per-key accepted-email
allowance (per hour/day) and a per-project daily aggregate (`SEND_LIMIT_*`, optional per-key
overrides via `pnpm api-key:limits`). Excess requests get `429` with `Retry-After`. The allowance is
strict (consumed in the same D1 transaction that accepts the email), replays of an idempotency key
never consume it, and an unavailable limiter refuses the request instead of allowing it. Windows
are fixed, so up to 2× a limit can pass across a boundary; unauthenticated traffic is not limited by
Andersend. Details and the onboarding workflow: `docs/consumer-onboarding.md`; first-consumer
checklist: `docs/first-consumer-rollout.md`.

## Current limitations

Not implemented (see `context.md` for the reasoning):

- Billing, commercial quotas, subscriptions, teams, organizations, multi-tenancy, public registration
- API key create/rotate/revoke over HTTP or in the dashboard — keys are minted with
  `pnpm api-key:create` (default `sender` scopes), re-scoped with `pnpm api-key:scopes` and revoked by
  setting `revoked_at` in D1; the dashboard view is read-only
- Delivery/bounce webhooks: production emails stop at `sent` (accepted by Cloudflare)
- Exactly-once external delivery: Andersend gives at-least-once publication and at most one provider
  call per ownership claim; an uncertain provider outcome becomes `delivery_unknown` and is never
  resent automatically (see "Reliability and idempotency")
- A CI deploy job for the API
- Advanced analytics and drag-and-drop email building

## Production deployment (API)

`apps/api` has a `production` Wrangler environment (`env.production` in
`apps/api/wrangler.jsonc`): `ENVIRONMENT=production`, `EMAIL_PROVIDER=cloudflare`, custom domain
`api.mail.andersseen.dev`. In production only database-backed API keys authenticate — the
`ANDERSEND_API_KEY` env key and the seeded `and_dev_` key are refused, and `/v1/dev/*` returns 404.

One-time provisioning (from `apps/api`):

1. `npx wrangler d1 create andersend-db` and paste the printed id over the placeholder
   `database_id` under `env.production` in `wrangler.jsonc`.
2. `npx wrangler queues create andersend-emails`.
3. `npx wrangler email sending enable andersseen.dev` (onboards the sending domain; check the
   Cloudflare plan requirements for Email Sending at this point).

Then, from the repo root:

```bash
pnpm db:migrate:remote                                   # apply D1 migrations to production
pnpm deploy:api                                          # wrangler deploy --env production
pnpm api-key:create --name falcotech --remote            # prints the key once
curl https://api.mail.andersseen.dev/health              # provider "cloudflare", readiness.configuration "valid"
```

`/health` reports **configuration** readiness only (`readiness.deliveryVerification` is always
`not_verified`). The API refuses to send (503) when the provider configuration is invalid — there is
no mock fallback in production — and rejects any `from` not listed in `ALLOWED_SENDERS` (403).
Listing a sender there does not verify it with Cloudflare; the domain must be onboarded for Email
Sending separately.

### Smoke test and delivery confirmation

```bash
ANDERSEND_API_KEY=<key> pnpm email:smoke --to you@example.com                 # local API, mock, no real email
ANDERSEND_API_KEY=<key> pnpm email:smoke --api-url https://api.mail.andersseen.dev \
  --to you@example.com --allow-production-send                                # sends ONE real email
```

It checks health, authenticates, submits one message, polls the status (bounded by `--timeout`) and
prints the event types; it never re-sends and never prints keys or bodies. `sent` means Cloudflare
**accepted** the message — receipt in the inbox must be confirmed independently. Full activation,
diagnosis and rollback steps: [`docs/production-runbook.md`](docs/production-runbook.md).
`client.send()` in the SDK likewise confirms acceptance by Andersend (HTTP 202), not delivery.

`api-key:create` also takes `--project-slug` / `--project-name` (default project:
`andersseen-personal`, created if missing) and works against the local database without
`--remote`. To revoke a key:
`npx wrangler d1 execute andersend-db --env production --remote --command "UPDATE api_keys SET revoked_at = datetime('now') WHERE name = 'falcotech'"`.

### Reliability and idempotency

`202` from `POST /v1/emails` means the email is **durably accepted** (stored together with its
`queued` event and a publish intent in one D1 transaction). It does not mean Cloudflare accepted it
(`sent`) or that it reached an inbox.

- **Retrying one logical message → reuse the same `Idempotency-Key`.** Same project + same key +
  equivalent request returns the original `id` (header `Idempotent-Replayed: true`), even when the
  retries run concurrently; the same key with a different request returns `409 conflict`. Never
  generate a fresh key per retry — that creates a new email. Keys are 1–255 visible ASCII
  characters without spaces (a UUID per logical message is ideal), unique per project. Two requests
  are "equivalent" when they agree on the effective sender, the recipient sets (order ignored),
  `replyTo`, `subject`/`html`/`text`, and for templates the template slug and `variables`
  (template edits between retries do not matter; replays are never re-rendered). Requests without a
  key are never de-duplicated.
- **Statuses:** `queued` → `processing` → `sent` (provider accepted) → `delivered` (confirmed; only
  the mock provider sets it today) or `failed` (the provider definitively did not accept it).
  `delivery_unknown` means the provider call may or may not have been accepted (timeout, crash,
  lost result); Andersend does not retry it or call it failed, and an operator resolves it
  (`pnpm queue:recovery`, see `docs/production-runbook.md`).
- **Retries:** only provider rejections that are safe to replay (rate limiting, sending-not-ready)
  are retried automatically — at most 3 provider calls with 30 s / 60 s backoff. Interrupted jobs
  that never started sending are recovered automatically by the cron dispatcher.
- **Limits:** no exactly-once guarantee (the provider offers no idempotency); the dispatcher runs
  every minute, so recovery latency is about a minute.

### Calling it from another project

Server-side only (never ship a key to a browser):

```ts
const response = await fetch("https://api.mail.andersseen.dev/v1/emails", {
  method: "POST",
  headers: {
    Authorization: `Bearer ${process.env.ANDERSEND_API_KEY}`,
    "Content-Type": "application/json",
    // ONE key per logical message, reused on every retry of that message (e.g. a UUID saved with
    // the form submission). A new key per retry would create a new email.
    "Idempotency-Key": messageId,
  },
  body: JSON.stringify({
    from: "hello@andersseen.dev",
    to: ["someone@example.com"],
    replyTo: "visitor@example.com",
    subject: "Hello",
    text: "Plain-text body",
  }),
});
// 202 → { id, status: "queued" }; poll GET /v1/emails/:id for the final status.
```

`from` must be on a domain onboarded in Cloudflare Email Sending. Browser origins that call the
API (e.g. the deployed dashboard) must be listed in `CORS_ORIGINS`; server-to-server callers don't
need to be.

### Use from a Cloudflare Worker

`@andersseen/andersend` (package docs: `packages/sdk/README.md`) needs only `fetch` (no Node built-ins, no sockets), so it runs unchanged in a
Worker. `client.send()` is the minimal "send one transactional email" call:

```ts
import {
  createAndersendClient,
  AndersendRateLimitError,
  AndersendSendError,
} from "@andersseen/andersend";

export default {
  async fetch(request: Request, env: { ANDERSEND_API_KEY: string }): Promise<Response> {
    const mail = createAndersendClient({
      apiKey: env.ANDERSEND_API_KEY, // wrangler secret, never a plain var
      defaultFrom: "ForgeCMS <login@forge.example.com>",
    });

    try {
      const { id } = await mail.send({
        to: "user@example.com",
        subject: "Your login code",
        text: "Your code is 482913. It expires in 10 minutes.", // text is mandatory, html optional
        idempotencyKey: `login:${userId}:${challengeId}`, // stable per logical message; reuse on retry
      });
      return Response.json({ id });
    } catch (error) {
      if (error instanceof AndersendRateLimitError)
        return new Response("Slow down", { status: 429 });
      if (error instanceof AndersendSendError && error.retryable)
        return new Response("Try again", { status: 503 });
      throw error;
    }
  },
};
```

Consumers that don't want to import the library can depend on this structural type; the client
satisfies it:

```ts
interface EmailSender {
  send(message: {
    to: string;
    subject: string;
    text: string;
    html?: string;
  }): Promise<{ id: string }>;
}
```

`send()` resolves with `{ id }` once the API has **accepted and queued** the message (status
`queued`); delivery to the provider happens afterwards, so a provider rejection shows up as status
`failed` on `GET /v1/emails/:id`, not as a thrown error.

**Errors** all extend `AndersendSendError` (itself an `AndersendApiError`) with `kind`, `retryable`,
`status` (`0` when there was no HTTP response) and `requestId`:

| Class                        | `kind`          | When                                                                | Retry? |
| ---------------------------- | --------------- | ------------------------------------------------------------------- | ------ |
| `AndersendInvalidInputError` | `invalid_input` | Bad address/subject/text, or API 400/409/422 (`fields` lists names) | No     |
| `AndersendAuthError`         | `auth_config`   | 401/403 (bad or revoked key), 404 (wrong `baseUrl`)                 | No     |
| `AndersendRateLimitError`    | `rate_limit`    | 429 (`retryAfterSeconds` from `Retry-After`)                        | Yes    |
| `AndersendProviderError`     | `provider`      | 5xx, 408, network failure, unreadable response                      | Mostly |

Error messages are fixed strings: they never contain the API key, recipients, subject or body, and
the SDK never logs anything and never retries by itself. Don't log the `text` you pass in either —
for login codes, treat it as a secret. Note the API stores each email's body in D1 (visible in the
dashboard and `GET /v1/emails/:id`) like any other message.

**Sender domain (SPF / DKIM / DMARC).** Mail is only deliverable from a domain onboarded to
Cloudflare Email Sending (`npx wrangler email sending enable <domain>`, or the dashboard). That step
adds the SPF and DKIM records Cloudflare generates for the domain; copy them as shown rather than
writing them by hand. Add a DMARC record yourself, e.g. `_dmarc.<domain>` TXT
`v=DMARC1; p=quarantine; rua=mailto:dmarc-reports@<domain>` (start with `p=none` while checking
reports if you also send mail from that domain elsewhere). Use a recognisable sender name, always
send the plain-text part, and send only to real addresses while testing.

What `send()` validates: `to` is exactly one plain address (no lists, no display name), `subject` is
non-empty with no line breaks (header injection), `text` is non-blank, bodies are at most 500 000
characters, `from`/`replyTo` are well-formed addresses without control characters. What it does
**not** check: that DNS is configured or that the `from` domain is onboarded — the provider decides
that later, and a failure surfaces as status `failed` on the email.

## Package compatibility notes

- Angular is pinned to `^21.2.0` across the dashboard because Volt UI, Quartz Headless, Angular
  Movement, and Lumen Icons all declare `@angular/core`/`@angular/common` peer ranges of `^21.x`;
  Angular 22 is out on npm but would fall outside those peer ranges.
- `@cloudflare/vitest-pool-workers@0.19.0` ships a new `cloudflareTest()` Vitest plugin (replacing
  the older `defineWorkersConfig` API) and requires Vitest `^4.x`, so the whole monorepo uses
  Vitest 4 for consistency.
- Cloudflare's Email Service now sends via a plain JSON `env.EMAIL.send({...})` call; the legacy
  `EmailMessage`/`mimetext` MIME-construction path is only needed for advanced cases and was not
  used here.
