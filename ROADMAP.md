# Roadmap

Where Andersend is headed, in order. This is a direction, not a promise with dates — a
single-developer project moves items around freely. When a phase's scope changes, update this file
and, if the reasoning behind the change is non-obvious, add a note to `context.md` too. For "what's
true right now," see `STATE.md`; for "why we built it this way," see `context.md`.

Non-trivial items below should go through an OpenSpec change (`/opsx:propose`) rather than landing
directly — see `AGENTS.md`.

## Phase 0 — Foundation (done)

- `apps/api` (Hono on Cloudflare Workers): auth, projects, templates, emails, queue-driven send
  pipeline, event audit trail.
- `apps/dashboard` (Analog/Angular, zoneless): full CRUD UI over the API, no hardcoded data.
- `apps/web`: static marketing/landing page.
- Shared packages: `contracts`, `database`, `email-core`, `email-templates`, `sdk`.
- Local dev loop: `pnpm dev`, D1 migrations + seed, mock email provider with deterministic failure
  case.
- CI (`.github/workflows/ci.yml`): lint/typecheck/test/build on every PR; `apps/dashboard` and
  `apps/web` deploy to Cloudflare Workers on push to `main`.
- `main` branch protection via GitHub rulesets on both `andersseen/andersend` and
  `andersseen/imageryx` (PR required, 1 approval, stale-review dismissal, conversation resolution,
  required status check, no force-push/deletion, admins included, single emergency bypass actor).
- Agentic-development scaffolding: `AGENTS.md` as the single instructions source (`CLAUDE.md` now
  just points to it), OpenSpec (`openspec/`) for spec-driven changes, `ROADMAP.md`/`STATE.md` for
  direction and live status.

## Phase 1 — Real Cloudflare deployment for `apps/api` (deployed; first verified send pending)

Code side landed with the `api-production-deployment` OpenSpec change: `env.production` Wrangler
environment (`EMAIL_PROVIDER=cloudflare`, custom domain `api.mail.andersseen.dev`),
database-backed API keys, `CORS_ORIGINS`, `pnpm deploy:api` / `db:migrate:remote` /
`api-key:create`. Production-readiness hardening (`production-email-readiness`: fail-closed config, sender policy,
readiness health, smoke test, runbook) is in PR. Provisioning steps 1–2 and the migration/deploy/key
steps below are reported done in STATE.md; the open gate is Email Sending activation and an
inbox-confirmed smoke send (`docs/production-runbook.md`). Original list (`docs/deployment.md` "Production deployment (API)"):

1. `wrangler d1 create andersend-db` — paste the id into `env.production` in
   `apps/api/wrangler.jsonc`.
2. `wrangler queues create andersend-emails`.
3. `wrangler email sending enable andersseen.dev`.
4. `pnpm db:migrate:remote`, `pnpm deploy:api`, mint a key with `--remote`.
5. Dogfood: switch FalcoTech's contact form (`src/server/routes/api/contact.post.ts`) from
   Resend to Andersend, keeping Resend as a fallback until it has proven itself.
6. Wire an `apps/api` deploy job into CI (mirroring `deploy-dashboard`/`deploy-web`, `needs: build`,
   push to `main` only).

## Phase 1b — Queue reliability (engineering done in PR; rollout pending)

`queue-reliability`: transactional outbox, race-safe idempotency, atomic claims, bounded retries,
`delivery_unknown` + operator recovery (`pnpm queue:recovery`). Rollout is owner-gated (migration
0007, `IDEMPOTENCY_FINGERPRINT_KEY`, deploy with the Cron Trigger). It does not close the Phase 1
gate: a real inbox-confirmed send is still outstanding.

## Phase 1c — Security & sensitive data (engineering done in PR; rollout pending)

`security-sensitive-data`: scoped keys with a least-privilege default and migration, sensitive
messages with expiry and erase-on-settle, metadata-only read contracts, sanitized errors/logs,
automated retention (shipped as `report` mode for production), safe dashboard previews. Prepares
the portfolio and Estética PM/ForgeCMS to send auth codes and recovery links. Rollout is owner-gated
(migration 0008 → deploy → upgrade owner keys → `RETENTION_MODE=enforce`).

## Phase 1d — SDK distribution (engineering done in PR; first npm publish owner-gated)

`sdk-distribution`: `@andersseen/andersend` `0.1.0` as an independently installable ESM package
(contracts bundled, `zod` only dependency), packed-tarball consumer tests in CI, hardened transport,
owner-gated OIDC release workflow. **Not published.** Owner: license, `npm-release` environment, first
publish/Trusted Publisher — `docs/sdk-release.md`. Next consumers: portfolio, Estética PM, ForgeCMS.

## Phase 1e — First consumer readiness (engineering done in PR; rollout owner-gated)

`first-consumer-readiness`: strict per-key/per-project sending limits (migration 0009), a real-stack
packed-SDK integration test in CI, consumer onboarding guide, the portfolio contact-form migration
prepared as a tested patch, and one consolidated rollout checklist (`docs/first-consumer-rollout.md`).
Open, owner-gated: SDK license + first publish, apply migrations 0007–0009 and deploy, Email Sending
activation and an inbox-confirmed smoke send, then the portfolio PR and deployment. ForgeCMS and
Estética PM integrations are later and separate.

## Phase 2a — Secure dashboard access (engineering done in PR; activation owner-gated)

`secure-dashboard-access`: Cloudflare Access verified in the dashboard Worker, a same-origin backend
holding the operator key, read-only key inventory. Owner: deploy the API, create the operator key and
Access application, set secrets, attach the hostname, verify a live session
(`docs/dashboard-access.md`).

## Phase 2b — API key lifecycle

create/rotate/revoke endpoints and dashboard UI, on top of the authenticated boundary. Also pending:
dashboard UI library upgrades to the landing page's versions.

## Later

- Delivery/bounce webhooks so production emails move past `sent` (they would also let
  `delivery_unknown` emails resolve automatically).
- Application-level encryption of queued sensitive content (residual exposure documented in
  `security-sensitive-data/design.md`); optional automated full-record deletion; a Dead Letter Queue
  only if state-based recovery proves insufficient.
- Optional Cloudflare WAF rule for unauthenticated traffic on the API hostname (per-key limits exist).

## Explicitly not planned (revisit only if the project's scope changes)

Per `context.md` / README "Scope and limitations" — these are deliberate omissions for the
single-developer scope, not gaps to quietly fill in:

- Billing, subscriptions, plans
- Teams, organizations, multi-tenancy, public registration/invites
- Advanced analytics, drag-and-drop email builder

If any of these become real requirements, that's a scope change worth discussing before it becomes
a change proposal — it affects the schema assumptions documented in `context.md`.
