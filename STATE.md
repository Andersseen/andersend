# State

Snapshot of where the project actually is right now — update this at the end of a session that
changes it. This is the "what's true today" doc; `ROADMAP.md` is "where we're headed" and
`context.md` is "why we built it this way." Don't let this file go stale — a wrong STATE.md is worse
than none, since the next session will trust it.

**Last updated:** 2026-12-19 (first-consumer-readiness)

## Current phase

**Phase 1: `apps/api` is deployed, but the live Worker is OLD code.** `andersend-api-production` on
`https://api.mail.andersseen.dev` (D1 `andersend-db` in WEUR, queue `andersend-emails`, one key
`falcotech`) answers `/health` **without** a `readiness` block (observed 2026-12-18 20:44 UTC and again
2026-12-19 17:56 UTC), i.e. it
predates PR #7. Migrations 0001–0006 are reported applied (historical); **0007 and 0008 have not been
verified on production** and nothing newer than that report is assumed. **Cloudflare Email Sending for
`andersseen.dev` is not verified**, so production delivery is **not verified**. See `ROADMAP.md`
Phase 1.

## Merged vs deployed

| Change                                                    | In `main`                   | Deployed to production                                 |
| --------------------------------------------------------- | --------------------------- | ------------------------------------------------------ |
| PR #6 `sdk-send-api`                                      | merged 2026-12-16           | n/a (SDK unpublished)                                  |
| PR #7 `production-email-readiness`                        | merged 2026-12-18           | **no** (live `/health` lacks `readiness`)              |
| PR #8 `queue-reliability` (migration 0007)                | merged 2026-12-18           | **no / unverified**                                    |
| PR #9 manually gated API deployment workflow              | merged 2026-12-18           | workflow exists; **never run**                         |
| PR #10 `security-sensitive-data` (migration 0008)         | merged 2026-12-18           | **no**                                                 |
| PR #11 `sdk-distribution` (`@andersseen/andersend` 0.1.0) | merged 2026-12-19 (8efaa94) | n/a — **not published** (`npm view` → 404, 2026-12-19) |
| `first-consumer-readiness` (migration 0009)               | PR open (not merged)        | **no**                                                 |

CI on `main` @ `87061e2` (run 50378114928): build, **Deploy dashboard** and **Deploy landing page**
all **passed** (verified with `gh run view`). The earlier dashboard `Authentication error [code:
10000]` failure is resolved on `main`; failed runs on older commits are history, not current state.

## What's live

- `apps/api`: deployed manually; see above — it is old code. Locally it uses the mock provider.
- `apps/dashboard` and `apps/web`: built and CI-deployed to Cloudflare on every push to `main`
  (`deploy-dashboard` / `deploy-web` in `.github/workflows/ci.yml`). The deployed dashboard is not
  pointed at a production API and its bundle never carries a production key (see `context.md`).
- `main` branch protection: GitHub rulesets on `Andersseen/andersend` and `Andersseen/imageryx`
  (PR required, 1 approval, required status check `Lint, typecheck, test, build`, no
  force-push/deletion, single bypass actor `Andersseen`).
- Agentic-dev scaffolding: `AGENTS.md`, OpenSpec 1.7.0 (run via
  `pnpm dlx @fission-ai/openspec@1.7.0` — not installed as a dependency), `ROADMAP.md`, this file.

## In flight / not yet committed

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
- `feat/first-consumer-readiness` (OpenSpec `first-consumer-readiness`, **PR open, not merged, nothing
  deployed/published**): strict sending limits (per-key requests/min, per-key emails/hour+day,
  per-project emails/day; D1 CHECK-guarded counters consumed atomically with acceptance; 429 +
  `Retry-After`; fail closed; bounded cleanup; per-key overrides via `pnpm api-key:limits`), migration
  `0009_sending_limits.sql` (**not applied anywhere remote**), a real-stack integration test (packed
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
  unauthenticated traffic; no key create/rotate/revoke endpoints or UI (owner CLI only); no production
  dashboard login.
- No exactly-once delivery (provider has no idempotency). Uncertain provider outcomes become
  `delivery_unknown` and need an operator (`pnpm queue:recovery`); sensitive ones are erased and not
  resendable. Recovery needs the Cron Trigger deployed. Real production delivery remains
  **unverified** (activation gate open).
- Key revocation is a manual SQL `UPDATE`.
