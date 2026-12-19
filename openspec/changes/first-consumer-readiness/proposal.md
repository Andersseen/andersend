## Why

Andersend is about to get its first real consumer (the portfolio contact form, replacing a direct
Resend call), followed later by Estética PM and ForgeCMS authentication mail. Today nothing bounds
what a valid API key can submit: a leaked or looping consumer could burn Cloudflare Email Sending
quota, D1 writes, Queue messages and Worker time, and `STATE.md` lists "no rate limiting" as a known
gap. There is also no repeatable way to onboard a consumer, and the SDK is only tested against
controlled `fetch` stubs, never against the real API, D1, outbox and queue consumer.

## What Changes

- **Sending limits** (strict, D1-backed): per-key request limit (per minute), per-key accepted-email
  allowance (per hour, per day) and per-project accepted-email aggregate (per day); optional per-key
  overrides (`pnpm api-key:limits`); HTTP 429 `rate_limited` with `Retry-After`; fail closed (503)
  when the counter store fails. Migration `0009_sending_limits.sql`. New API error code
  `rate_limited` (additive).
- **Atomic with acceptance**: the accepted-email allowance is consumed in the same D1 batch as the
  email/event/outbox rows, so parallel requests cannot bypass it and a refused send leaves nothing
  behind. Idempotent replays never consume it.
- **Bounded retention**: counter rows of finished windows are deleted by the scheduled maintenance
  pass.
- **Real-stack integration test** (`pnpm --filter @andersseen/api test:integration`, run in CI): the
  _packed SDK tarball_ installed into an isolated consumer talks to the actual Worker (`wrangler dev`:
  local D1, local Queue, mock provider).
- **Consumer onboarding** guide (`docs/consumer-onboarding.md`): portfolio, Estética PM, ForgeCMS;
  least-privilege sender keys, one project per application, allowances, rotation, troubleshooting.
- **Portfolio migration pack** (`docs/consumer-integration-portfolio.md`) and a consolidated,
  evidence-based rollout checklist (`docs/first-consumer-rollout.md`).
- Docs: README, ARCHITECTURE, STATE, ROADMAP, context, runbook, SDK README.

## Capabilities

### New Capabilities

- `sending-limits`: bounded request rate and accepted-email allowance per key and project.
- `consumer-onboarding`: how a consumer application is provisioned and verified.

### Modified Capabilities

- `api-errors` (contracts): adds `rate_limited` (HTTP 429). Existing codes and statuses unchanged.

## Non-goals

Billing/commercial quotas, public registration, dashboard authentication, key lifecycle over HTTP,
campaigns, delivery/bounce webhooks, enterprise anti-abuse infrastructure (WAF, bot management,
per-IP limiting of unauthenticated traffic), framework upgrades, the actual ForgeCMS integration,
Estética PM production changes, SDK version bump (the SDK public surface does not change; `0.1.0`
is still unpublished), publishing, migrating or deploying anything remote.
