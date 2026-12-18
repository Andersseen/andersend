## Why

The API is deployed, but the first real send has not happened. Before enabling Cloudflare Email
Sending, the send path must stop being able to degrade silently: `EMAIL_PROVIDER` fell back to the
mock provider for any unrecognised value (even in production), any sender could be used, `/health`
could not tell "configured" from "working", provider exception messages were persisted verbatim,
and there was no repeatable way to prove a send end to end. This change makes the path fail closed,
observable and testable, without redesigning the platform.

## What Changes

- Fail-closed configuration (`apps/api/src/lib/config.ts`): recognised `EMAIL_PROVIDER` only, mock
  rejected in production, `EMAIL` binding required for `cloudflare`, unknown `ENVIRONMENT` treated
  as production, sender allow-list required in production.
- Sender policy (`ALLOWED_SENDERS`, `DEFAULT_FROM`): strict address parsing (`parseEmailAddress`),
  display-name aware, control characters rejected, unauthorised senders rejected with 403 before
  anything is persisted or queued.
- `/health` gains an optional `readiness` object and `provider: "invalid"`; `POST /v1/emails`
  returns 503 `provider_unavailable` when configuration is invalid; the queue consumer fails jobs
  with `provider_misconfigured` instead of mock-sending or losing them.
- `CloudflareEmailProvider` hardened: strict address mapping, documented error-code mapping to
  fixed non-sensitive messages, rejects a response without `messageId`; direct tests with a fake
  binding. Raw provider/exception messages are no longer persisted.
- Structured logs correlate `requestId` → `emailId` → queue outcome (job carries optional
  `requestId`), with duration and sanitized provider code, and no recipients or bodies.
- `pnpm email:smoke`: bounded, single-send, redacting production smoke test with explicit opt-in.
- Runbook and documentation reconciliation (`docs/production-runbook.md`, README, STATE, ROADMAP).

## Non-goals

SDK publication, billing, public registration, multi-tenancy, campaigns, dashboard auth, API key
lifecycle, queue recovery / transactional outbox, delivery or bounce webhooks, automatic
production deploys, Angular/Analog upgrades, consumer-repo changes, body-retention policy and
scoped access (next security increment), a sender/domain management UI, Cloudflare domain
verification inside Andersend.

## Capabilities

### New Capabilities

- `email-production-readiness`: fail-closed provider configuration, sender policy, readiness
  diagnostics, safe observability and the smoke-test workflow.

### Modified Capabilities

- `sdk-send` (unarchived change `sdk-send-api`): no code change; its `503` mapping to a retryable
  provider error is now also exercised by `provider_unavailable`.

## Impact

`packages/contracts` (health, `provider_unavailable`, address parsing), `packages/email-core`
(sender policy, Cloudflare provider, processing service), `apps/api` (config, factory, health,
emails route, queue, wrangler vars, smoke script), dashboard provider label. HTTP changes are
additive except two intended behaviour changes: invalid `from` control characters now return 422,
and invalid configuration now returns 503/403 where it previously queued.

## Reconciliation of existing changes

- `api-production-deployment`: all tasks were checked, but "send a real email" was never done
  (STATE: Email Sending not enabled). It stays **unarchived** until the operational gate in
  `tasks.md` §7 passes.
- `sdk-send-api`: implemented and merged in PR #6 (SDK still private/unpublished). Its tasks are
  complete; it can be archived independently, but is left in place here to keep this change
  focused.
