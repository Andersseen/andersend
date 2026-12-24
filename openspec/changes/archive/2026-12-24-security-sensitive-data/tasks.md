## 1. Repository and analysis

- [x] 1.1 Sync `main` (87061e2), verify PR #7/#8/#9 are merged, branch `feat/security-sensitive-data`
- [x] 1.2 Read AGENTS/README/ARCHITECTURE/STATE/ROADMAP/context/runbook/workflows and the audited code
- [x] 1.3 Reproduce the audited problems on unmodified `main` (consumer key reaches api-keys, stats,
      templates, email list; code readable via detail and `?q=`; raw message logged; malformed JSON → 500; no expiry/content-state columns)

## 2. Contracts

- [x] 2.1 `scopes.ts`: vocabulary, presets, fail-closed `parseStoredScopes`, `hasScopes`
- [x] 2.2 Send request: `sensitive`, `expiresInSeconds` (bounded); responses: metadata-only
      `emailResponse`, `emailStatusResponse`, `emailContentResponse`, `contentState`; `content_purged` event; key `scopes`

## 3. Database

- [x] 3.1 Migration `0008_security_sensitive_data.sql` (scopes, sensitive, expires_at, content_state, partial indexes)
- [x] 3.2 Metadata-only selects (DB-side subject/content filtering), status/content readers, search without sensitive subjects
- [x] 3.3 Expiry guards in claim / send marker / queued sweep / reconciliation; `completeExpired`
- [x] 3.4 Scrub sensitive content inside every settling transaction (accepted, rejected, unknown, exhausted, expired)
- [x] 3.5 `retention.ts`: bounded, indexed, event-emitting purges; report builder
- [x] 3.6 Operator `resend` refuses expired / purged / sensitive messages; recovery report shows `resendable`
- [x] 3.7 Event payload allow-list projection

## 4. email-core

- [x] 4.1 `processEmailJob`: deadline check before the send marker, after a refused marker, and before scheduling a retry; `expired` outcome

## 5. API

- [x] 5.1 `AuthResult.scopes`, request context `auth`, `requireScope()` on every route
- [x] 5.2 Email routes: send policy, `/status`, `/content`, metadata-only list/detail
- [x] 5.3 `private, no-store` headers; sanitized error handler, validation issues, HTTPException mapping
- [x] 5.4 Maintenance: expiry sweep, retention pass (`RETENTION_*`), sanitized summary
- [x] 5.5 Idempotency: policy fields join the canonical form only when set (v1 fingerprints stay valid)
- [x] 5.6 Owner tooling: `api-key:create --preset/--scopes`, `api-key:scopes`, `queue:recovery retention`, resend preflight
- [x] 5.7 Smoke test uses only `emails:send` + `emails:status`

## 6. SDK and dashboard

- [x] 6.1 SDK: `getStatus`, `getContent`, send policy fields and local validation
- [x] 6.2 Dashboard: sensitive/purged/restricted states, safe sandboxed preview, subject labels, scopes, no production key in the bundle

## 7. Tests

- [x] 7.1 Authorization matrix, fail-closed metadata, legacy key, project isolation, route-coverage proof
- [x] 7.2 Sensitive-data leakage (reads, search, events, errors, logs), erasure on every settle path
- [x] 7.3 Expiry (claim, marker, retry, maintenance, reconciliation, recovery, ambiguous outcomes)
- [x] 7.4 Retention (eligibility, bounds, idempotence, concurrency, report mode, idempotency compatibility)
- [x] 7.5 Migration 0008 upgrade from the 0007 schema, fresh install, dev key, index plans

## 8. Documentation and verification

- [x] 8.1 README, ARCHITECTURE, AGENTS, STATE, ROADMAP, context, runbook (matrix, presets, rollout, limits)
- [x] 8.2 format:check, lint, typecheck, test, build, test:e2e, openspec validate, wrangler types, Worker dry-run, smoke (local mock)
