# State

Snapshot of where the project actually is right now — update this at the end of a session that
changes it. This is the "what's true today" doc; `ROADMAP.md` is "where we're headed" and
`context.md` is "why we built it this way." Don't let this file go stale — a wrong STATE.md is worse
than none, since the next session will trust it.

**Last updated:** 2026-12-22 (secure-dashboard-access)

## Current phase

**Phase 1: `apps/api` is deployed; delivery is not verified.** On 2026-12-22 20:37 UTC
`https://api.mail.andersseen.dev/health` answered `ok`, `provider: cloudflare`, with a `readiness`
block (`configuration: valid`, database/queue/email bindings present, restricted senders,
`deliveryVerification: not_verified`). Earlier observations (2026-12-19) had no `readiness` block, so
it has been redeployed since. **Which commit is live is unknown**, the manual deployment workflow has
no recorded runs, and **migrations 0007-0009 are not verified** on production. **Cloudflare Email
Sending for `andersseen.dev` is not verified**, so production delivery is **not verified**.

## Secure dashboard access (PR open)

| Item                             | State                                                 |
| -------------------------------- | ----------------------------------------------------- |
| Authentication implementation    | done in the branch, not merged                        |
| Local verification               | unit, integration, browser tests (simulated identity) |
| Cloudflare Access configuration  | not done (owner)                                      |
| Dashboard -> API integration     | verified against the local API only                   |
| Authenticated production session | never verified                                        |

Merging deploys a dashboard with no public address that refuses every request until the owner follows
`docs/dashboard-access.md`.

## Merged vs deployed

| Change                                                    | In `main` | Production                                                    |
| --------------------------------------------------------- | --------- | ------------------------------------------------------------- |
| PR #7 `production-email-readiness`                        | merged    | live (has `readiness`)                                        |
| PR #8 `queue-reliability` (migration 0007)                | merged    | **unverified**                                                |
| PR #10 `security-sensitive-data` (migration 0008)         | merged    | **unverified**                                                |
| PR #11 `sdk-distribution` (`@andersseen/andersend` 0.1.0) | merged    | **not published** (npm 404, 2026-12-22); license `UNLICENSED` |
| PR #12 `first-consumer-readiness` (migration 0009)        | merged    | **unverified**                                                |
| PR #13-#15 landing page and documentation                 | merged    | landing page deployed by CI                                   |

CI on `main` @ `840eeb5` (run 50662080159): all five jobs passed (verified 2026-12-22). A successful
dashboard deploy job is not a verified authenticated session.

The portfolio migration is prepared as a patch only and is not ready to apply until the SDK is
published and delivery is inbox-confirmed (`docs/first-consumer-rollout.md`).

## What's live

- `apps/api`: deployed manually; see above — it is old code. Locally it uses the mock provider.
- `apps/dashboard` and `apps/web`: built and CI-deployed on every push to `main`. The dashboard
  currently deployed from `main` is still the old static bundle with no production access.
- `main` branch protection: GitHub rulesets on `Andersseen/andersend` and `Andersseen/imageryx`
  (PR required, 1 approval, required status check `Lint, typecheck, test, build`, no
  force-push/deletion, single bypass actor `Andersseen`).
- Agentic-dev scaffolding: `AGENTS.md`, OpenSpec 1.7.0 (run via
  `pnpm dlx @fission-ai/openspec@1.7.0` — not installed as a dependency), `ROADMAP.md`, this file.

## Recently landed

- `security-sensitive-data` (PR #10, **merged to `main`, not deployed**): scoped API keys (`emails:send|status|read|content`, `templates:read|write`,
  `api-keys:read`, `stats:read`, `dev:reset`) enforced by `requireScope()` on every route; existing
  keys migrated to least privilege (send + status); `sensitive` + `expiresInSeconds` message policy
  with content erased in the settling transaction; deadline enforced at claim, send marker, retry,
  reconciliation, re-dispatch and operator resend; metadata-only list/detail plus `/status` and
  `/content`; `private, no-store`; sanitized error/log output; bounded automated retention
  (`RETENTION_MODE`, shipped as `report` for production); dashboard safe-preview/states. Adds
  migration `0008_security_sensitive_data.sql` — **not applied to production**. Rollout (migrate →
  deploy → upgrade owner keys → flip retention to `enforce`) is owner-gated: runbook section
  "Security & sensitive data: rollout".
- `first-consumer-readiness` (PR #12, merged): strict sending limits (per-key requests/min, per-key emails/hour+day,
  per-project emails/day; D1 CHECK-guarded counters consumed atomically with acceptance; 429 +
  `Retry-After`; fail closed; bounded cleanup; per-key overrides via `pnpm api-key:limits`), migration
  `0009_sending_limits.sql` (**remote state unverified**), a real-stack integration test (packed
  SDK tarball → `wrangler dev` Worker with local D1/queue/mock provider; CI step), consumer onboarding
  guide, portfolio contact-form patch (`docs/portfolio-migration/`, unit tested, **not in the
  portfolio repo** because the SDK is unpublished), consolidated checklist
  `docs/first-consumer-rollout.md`.
- `sdk-distribution` (PR #11, **merged to `main`, nothing published**):
  `@andersseen/andersend` `0.1.0` — ESM `dist/` + bundled `.d.ts` (contracts inlined, `zod` only
  dependency), generated manifest, tarball gate, 6 isolated consumer fixtures (Node ESM, TS
  NodeNext/Bundler, Worker via Miniflare, Analog route, ForgeCMS-style adapter; Node 22 + 24 in CI),
  hardened transport (timeout, signal, `Retry-After` fix, config validation, sanitized errors), CI job
  `sdk-package`, owner-gated `release-sdk.yml`. **Owner actions before first publish:** choose a
  license (currently `UNLICENSED`), create the `npm-release` environment, first publish / Trusted
  Publisher — `docs/sdk-release.md`. Supported: Node ≥ 22 (22, 24 tested; 20.20 passed locally, not
  claimed), Workers, Analog server routes.
- OpenSpec `api-production-deployment` stays open until a real send is confirmed in an inbox.

## Next up

1. Owner: verify/enable Cloudflare Email Sending for `andersseen.dev`, apply migrations, deploy
   (manual workflow or `pnpm deploy:api`), then run `pnpm email:smoke --allow-production-send` with a
   **sender-preset** key and confirm inbox receipt — `docs/production-runbook.md`. **Production
   delivery is not verified until that is done.**
2. After the SDK is published and the API deployed/inbox-verified: open the portfolio PR from the
   prepared patch (`docs/consumer-integration-portfolio.md`; explicit `CONTACT_EMAIL_PROVIDER`
   switch, no automatic fallback), then give Estética PM and ForgeCMS their **own** sender keys.
3. Review `RETENTION_MODE=report` counts after deploy, then set `enforce`.

## Known gaps to keep in mind

- Production emails stop at `sent` (no delivery webhooks). `sent` = accepted by Cloudflare.
- Queued/processing sensitive content is plaintext in D1 and in the Worker until delivery settles
  (no application-level encryption); backups/Time Travel are Cloudflare's and are not erased on demand.
- Sending limits are strict per key/project but fixed-window (≤ 2× across a boundary) and do not cover
  unauthenticated traffic; no key create/rotate/revoke endpoints or UI (owner CLI only); the production
  dashboard login is not activated yet.
- No exactly-once delivery (provider has no idempotency). Uncertain provider outcomes become
  `delivery_unknown` and need an operator (`pnpm queue:recovery`); sensitive ones are erased and not
  resendable. Recovery needs the Cron Trigger deployed. Real production delivery remains
  **unverified** (activation gate open).
- Key revocation is a manual SQL `UPDATE`.
