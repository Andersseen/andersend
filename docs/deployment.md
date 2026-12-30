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

### Moving the landing page to its own domain

`andersend.andersseen.dev` is the intended address. On 2026-12-30 it answers Cloudflare error 1033:
its DNS record points to a tunnel that is not running, not to this site.

1. **Free the name.** In Cloudflare, `andersseen.dev` → DNS → Records, look at the `andersend`
   record. Remove it, and the tunnel's public hostname with that name, once nothing uses them.
2. **Connect it.** Workers & Pages → `andersend-web` → Custom domains → Set up a custom domain →
   `andersend.andersseen.dev`. Cloudflare creates the DNS record. Adding the record by hand without
   this step answers error 522.
3. **Wait** until the domain shows as active and `https://andersend.andersseen.dev` opens the page.
4. **Change the address in the repository**, in one pull request: `SITE_URL` in `apps/web/site.ts`
   (canonical and share tags follow it), README.md and STATE.md. A browser test fails while any of
   the two documents does not link to `SITE_URL`. Then set the repository's website on GitHub.
5. **Redirect the old address.** Account → Bulk Redirects: a list with `andersend-web.pages.dev` →
   `https://andersend.andersseen.dev`, status 301, with "Preserve query string", "Subpath matching"
   and "Preserve path suffix", and a rule that uses the list. Leave "Include subdomains" off so
   preview deployments keep working.

Step 4 goes after step 3: a canonical address that does not answer hides the page from search
engines.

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
