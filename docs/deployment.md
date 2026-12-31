# Deployment

How each app reaches Cloudflare. The step-by-step production procedure (activation, diagnosis,
rollback) is the [production runbook](production-runbook.md); what is actually deployed today is in
[STATE.md](../STATE.md).

## Deploying the dashboard and the landing page

Both deploy to Cloudflare, to different products. The dashboard is a Worker that serves its static
build (`dist/client`) behind an authentication boundary (`apps/dashboard/worker`): it serves nothing
until Cloudflare Access and its secrets are configured, see
[dashboard access](dashboard-access.md). The landing page deploys to **Cloudflare Pages**
(`apps/web/wrangler.jsonc`'s `pages_build_output_dir`), a deliberate exception; see `context.md`.

**Locally**, once you've run `wrangler login` once:

```bash
pnpm deploy:dashboard   # builds dist/client, then `wrangler deploy` from apps/dashboard
pnpm deploy:web         # builds dist/analog/public, then `wrangler pages deploy` from apps/web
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

### The landing page's domain

The page lives at `https://andersend.andersseen.dev`, connected on 2026-12-30 under Workers & Pages →
`andersend-web` → Custom domains. Its DNS record wins over the wildcard `*.andersseen.dev`, which
goes to a tunnel; leave the wildcard alone, other names use it.

The address is written once, in `SITE_URL` (`apps/web/site.ts`): the canonical address and the share
tags follow it, and a browser test fails while README.md or STATE.md link elsewhere. To move the page
again, connect the new domain first and change `SITE_URL` only when it opens: a canonical address that
does not answer hides the page from search engines.

`andersend-web.pages.dev` still answers with the same page, whose canonical address is the new one. To
redirect it: Account → Bulk Redirects, a list with `andersend-web.pages.dev` →
`https://andersend.andersseen.dev`, status 301, with "Preserve query string", "Subpath matching" and
"Preserve path suffix", and a rule that uses the list. Leave "Include subdomains" off so preview
deployments keep working.

## Production deployment (API)

`apps/api` has a `production` Wrangler environment (`env.production` in
`apps/api/wrangler.jsonc`): `ENVIRONMENT=production`, `EMAIL_PROVIDER=cloudflare`, custom domain
`api.mail.andersseen.dev`. In production only database-backed API keys authenticate — the
`ANDERSEND_API_KEY` env key and the seeded `and_dev_` key are refused, and `/v1/dev/*` returns 404.

One-time provisioning (from `apps/api`):

1. `npx wrangler d1 create andersend-db` and paste the printed id over the placeholder
   `database_id` under `env.production` in `wrangler.jsonc`.
2. `npx wrangler queues create andersend-emails` and
   `npx wrangler queues create andersend-delivery-events`. A deployment fails without both.
3. `npx wrangler email sending enable andersseen.dev` (onboards the sending domain; check the
   Cloudflare plan requirements for Email Sending at this point).

Then, from the repo root:

```bash
pnpm db:migrate:remote                                   # apply D1 migrations to production
pnpm deploy:api                                          # wrangler deploy --env production, tagged with the commit
pnpm api:status                                          # live commit and pending migrations (read only)
pnpm api-key:create --name falcotech --remote            # prints the key once
curl https://api.mail.andersseen.dev/health              # provider "cloudflare", readiness.configuration "valid"
```

`/health` reports **configuration** readiness only (`readiness.deliveryVerification` is always
`not_verified`). The API refuses to send (503) when the provider configuration is invalid — there is
no mock fallback in production — and rejects any `from` not listed in `ALLOWED_SENDERS` (403).
Listing a sender there does not verify it with Cloudflare; the domain must be onboarded for Email
Sending separately.

### Templates made of blocks

Migration 0011 adds `templates.design`. Apply it **before** deploying the API that uses it
(`pnpm db:migrate:remote`, then `pnpm deploy:api`): that version writes the column on every save.

### Delivery and bounce events

Cloudflare publishes what each recipient's server did with an email. Andersend reads it from the
queue `andersend-delivery-events` and shows it as `delivery`. To turn it on, in this order:

1. `npx wrangler queues create andersend-delivery-events` (once, from `apps/api`).
2. `pnpm db:migrate:remote` (adds `email_deliveries`; the running version ignores it).
3. `pnpm deploy:api`.
4. In the Cloudflare dashboard, Queues → `andersend-delivery-events` → Subscriptions → Subscribe to
   events: source Email Service, the sending domain, and the six `message.*` events. Cloudflare allows
   one subscription per sending domain, so delete any earlier one first.

To check it, send an email and open it in the dashboard: "Delivery" says "Delivered" within seconds.
To turn it off, disable the subscription. Emails go out either way. Emails sent before step 4 have no
news, and `delivery` stays `null`.

### Smoke test and delivery confirmation

```bash
ANDERSEND_API_KEY=<key> pnpm email:smoke --to you@example.com                 # local API, mock, no real email
ANDERSEND_API_KEY=<key> pnpm email:smoke --api-url https://api.mail.andersseen.dev \
  --to you@example.com --allow-production-send                                # sends ONE real email
```

It checks health, authenticates, submits one message, polls the status (bounded by `--timeout`) and
prints the event types; it never re-sends and never prints keys or bodies. `sent` means Cloudflare
**accepted** the message — receipt in the inbox must be confirmed independently. Full activation,
diagnosis and rollback steps: [`docs/production-runbook.md`](production-runbook.md).
`client.send()` in the SDK likewise confirms acceptance by Andersend (HTTP 202), not delivery.

`api-key:create` also takes `--project-slug` / `--project-name` (default project:
`andersseen-personal`, created if missing) and works against the local database without
`--remote`. To revoke a key:
`pnpm api-key:revoke --project andersseen-personal --name falcotech --remote` (add `--apply` to execute).
