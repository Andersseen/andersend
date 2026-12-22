## Why

The dashboard is a static bundle that calls the API straight from the browser with the seeded
development key and has no owner authentication. It cannot be pointed at production: doing so would
mean publishing an administrative API key, and there is nothing to say who may open it.

## What Changes

- The dashboard Worker gains a server-side boundary: Cloudflare Access is the identity provider,
  the Worker verifies the Access JWT itself on every request (assets included) and allows only
  configured owner identities. Missing or invalid configuration closes everything.
- A same-origin backend-for-frontend (`/bff/*`) with an explicit route/method allow-list calls the
  Andersend API with a project-scoped operator key held only as a Worker secret.
- The browser no longer holds any API key, in development or production. A local-only auth mode
  keeps `pnpm dev` working.
- Authentication, forbidden, expired, unconfigured and connectivity states; identity and logout.
- A read-only API key inventory listing every key of the project with effective sending limits
  (`sendLimits`, additive and optional on `GET /v1/api-keys`).

## Capabilities

### New Capabilities

- `dashboard-access`: owner authentication, the BFF boundary and its security rules.
- `api-key-inventory`: read-only key inventory with sending-limit metadata.

## Impact

- `apps/dashboard` (Worker, client adapter, shell, pages), `apps/api` (`/v1/api-keys`),
  `packages/contracts` (additive schema), CI (dashboard checks), docs.
- **Deployment:** after merge the dashboard Worker has `workers_dev` and `preview_urls` disabled
  and refuses every request until the owner configures Access and secrets. No D1 migration.

## Non-goals

Public registration, passwords or email login; multi-tenancy, RBAC, project selection; API key
create/rotate/revoke; template create/delete in the dashboard; delivery webhooks; a UI redesign,
dependency major upgrades or an Angular major migration; changes to consumer repositories;
provisioning any real Cloudflare resource.
