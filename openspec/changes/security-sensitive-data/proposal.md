## Why

Andersend now carries real transactional mail for its first production consumers (a personal
portfolio and Estética PM through ForgeCMS), including **authentication codes and password-recovery
links**. After PR #7 (production email readiness), PR #8 (queue reliability) and PR #9 (manual
production deploy) the delivery path is dependable, but the _data_ path is not safe for secrets.
These were reproduced against `main` (87061e2) with throw-away tests before any change
(see `design.md` → "Reproduced problems"):

1. Every API key is a full project key. A key minted for a contact form can list API keys, read
   statistics, delete or rewrite templates and browse the whole email history.
2. `GET /v1/emails/:id` and `GET /v1/emails` return rendered HTML, text and template variables, so a
   one-time code is readable by any project key, and `?q=` searches subjects (an oracle).
3. Bodies, variables and subjects are stored forever; there is no retention.
4. A message delayed by the queue, a retry or a recovery action is sent no matter how old it is,
   so a code can be delivered long after it died.
5. The global error handler logs `err.message` and `err.stack`, which for D1/provider failures can
   contain recipients, subjects, codes, SQL parameters or an Authorization header; malformed JSON
   surfaces as an HTTP 500.

## What Changes

- **Scoped API keys** (`api_keys.scopes`): `emails:send`, `emails:status`, `emails:read`,
  `emails:content`, `templates:read`, `templates:write`, `api-keys:read`, `stats:read`, `dev:reset`.
  `requireScope()` middleware on every `/v1` route; unknown or malformed permissions grant nothing;
  `403 forbidden` for authenticated-but-unauthorized, `401` unchanged. Presets `sender` (default),
  `reader`, `admin`. Owner tooling: `api-key:create --preset/--scopes`, new `api-key:scopes list|set`.
- **Least-privilege migration**: migration 0008 moves every existing non-development key to the
  `sender` preset; the seeded `and_dev_` key keeps full local access (and stays refused in
  production). Explicit, owner-run upgrade path for keys that need more.
- **Sensitive messages**: `sensitive: true` (+ `expiresInSeconds`) on `POST /v1/emails`. Sensitive
  content is never returned by any endpoint or scope, no template variables are persisted, the
  subject is hidden and unsearchable, and the content is erased in the same transaction that
  settles delivery.
- **Expiry**: bounded deadline per message (sensitive default 15 min, max 24 h), enforced at claim,
  before the send marker, at retry scheduling, in stale-claim reconciliation, in the maintenance
  re-dispatch and in operator `resend`. An expired message is failed `message_expired`; an
  ambiguous outcome stays `delivery_unknown`.
- **Safe read contracts**: `emails:read` returns metadata only (no body/variables/idempotency key);
  new `GET /v1/emails/:id/status` (`emails:status`) and `GET /v1/emails/:id/content`
  (`emails:content`, non-sensitive only); explicit `contentState: stored | sensitive | purged`.
  `Cache-Control: private, no-store` on all `/v1` responses.
- **Retention**: bounded, indexed, idempotent purge in the existing cron (`RETENTION_MODE`,
  `RETENTION_CONTENT_DAYS`, `RETENTION_RECIPIENT_DAYS`); dry-run via `pnpm queue:recovery retention`.
- **Error hardening**: the global handler, validation errors and logs never contain exception
  messages, stacks or rejected input; diagnostics are request ID, route pattern, project ID and a
  stable sanitized code.
- **Dashboard**: restricted / sensitive / purged states, sandboxed + CSP-locked HTML preview, and no
  production key in the static bundle.
- **SDK**: `getStatus`, `getContent`, `sensitive`/`expiresInSeconds` on `client.send()`; the
  structural `EmailSender` type is unchanged.

**BREAKING (pre-1.0, owner-controlled consumers):** `GET /v1/emails`, `GET /v1/emails/:id` and
`/stats` no longer contain `html`, `text`, `variables` or `idempotencyKey` (use `/content`, which
needs `emails:content`); `subject` can be `null`; existing non-dev API keys lose everything but
send + status until the owner upgrades them.

## Non-goals

Public key-management endpoints, production dashboard login, public npm distribution, billing,
multi-tenancy, webhooks, application-level encryption, rate limiting, enterprise IAM, new
infrastructure or cron systems, changes to consumer repositories, production deployment or remote
migration (owner-gated).

## Capabilities

### New Capabilities

- `api-authorization`: scoped API keys, middleware, migration of existing keys, owner tooling.
- `sensitive-message-protection`: sensitive contract, expiry, safe read contracts, error/log hygiene.
- `content-retention`: erasure policy, automated bounded maintenance, idempotency compatibility.

## Impact

`packages/contracts` (scopes, email schemas, event type), `packages/database` (migration 0008,
repositories, retention), `packages/email-core` (expiry in `processEmailJob`), `apps/api` (auth,
routes, error handler, maintenance, scripts, wrangler vars), `packages/sdk`, `apps/dashboard`,
docs and runbook. New required configuration: none mandatory (`RETENTION_*` have safe defaults).
Migration 0008 must be applied **before** the new Worker is deployed.
