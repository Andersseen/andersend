## 1. Repository and audit

- [x] 1.1 Sync main, branch from origin/main (`92f6d33`), read docs and trace the send path
- [x] 1.2 Reconcile `api-production-deployment` (stays open) and `sdk-send-api` (merged, PR #6)

## 2. Configuration and sender policy

- [x] 2.1 `parseEmailAddress`, control-character rejection, `provider_unavailable` error code
- [x] 2.2 `resolveEmailConfig`, fail-closed factory, `successStatusFor`, `isProduction`
- [x] 2.3 `createSenderPolicy` + `ALLOWED_SENDERS`/`DEFAULT_FROM` vars, enforcement in `POST /v1/emails`
- [x] 2.4 Regression tests: all environments, invalid providers, missing bindings, sender policy

## 3. Diagnostics and observability

- [x] 3.1 `/health` readiness + dashboard labels + contract tests
- [x] 3.2 Queue consumer fails misconfigured jobs; structured correlated logs; sanitised errors

## 4. Provider adapter

- [x] 4.1 Verify against current Cloudflare docs and installed `SendEmail` types
- [x] 4.2 Harden `CloudflareEmailProvider`; direct fake-binding tests

## 5. Smoke test

- [x] 5.1 `scripts/email-smoke.ts` + `scripts/lib/smoke.ts`, `pnpm email:smoke`
- [x] 5.2 Mocked-HTTP tests (success, auth, provider failure, bad formats, network, timeout, config, opt-in, redaction)
- [x] 5.3 Ran against local `wrangler dev` (mock provider)

## 6. Docs and local verification

- [x] 6.1 `docs/production-runbook.md`, README, STATE, ROADMAP, context, AGENTS, `.dev.vars.example`
- [x] 6.2 format:check, lint, typecheck, test, build, test:e2e, `wrangler deploy --dry-run --env production`, openspec validate

## 7. Operational gate (manual, owner-authorised — NOT done)

- [ ] 7.1 Cloudflare Email Sending enabled and `andersseen.dev` verified (SPF/DKIM/DMARC)
- [ ] 7.2 `pnpm deploy:api` of this change
- [ ] 7.3 Real `pnpm email:smoke --allow-production-send` reaches `sent`
- [ ] 7.4 Inbox receipt independently confirmed; then archive `api-production-deployment`
