## 1. Sync, audit, spec

- [x] 1.1 Sync `main` (8efaa94), branch `feat/first-consumer-readiness`
- [x] 1.2 Audit the sending boundary; read-only operational baseline
- [x] 1.3 Proposal, design, delta specs

## 2. Sending limits

- [x] 2.1 Migration `0009_sending_limits.sql` (counters + per-key overrides)
- [x] 2.2 Repository (`allowances.ts`), atomic `acceptEmail` allowance, bounded purge
- [x] 2.3 API: `rate_limited` code, `Retry-After`, request-limit middleware, config parsing, fail-closed
- [x] 2.4 Owner CLI `pnpm api-key:limits` (dry run by default)
- [x] 2.5 Tests: allowance, 429/Retry-After, concurrency, independence, replay, expiry/cleanup, outage

## 3. SDK and integration

- [x] 3.1 SDK regression test on the real 429 envelope (no public API change, no version bump)
- [x] 3.2 Real-stack integration harness (packed tarball -> wrangler dev) + CI step

## 4. Documentation and consumers

- [x] 4.1 `docs/consumer-onboarding.md`, `docs/first-consumer-rollout.md`
- [x] 4.2 Portfolio migration pack; ForgeCMS contract
- [x] 4.3 README, ARCHITECTURE, STATE, ROADMAP, context, runbook, SDK README

## 5. Owner actions (not part of this change)

- [ ] 5.1 First npm publication and Trusted Publisher (SDK license decided: MIT)
- [ ] 5.2 Apply migrations 0007-0009 and deploy the API; Cloudflare Email Sending activation
- [ ] 5.3 Production sender key, approved limits, authorized smoke send, inbox confirmation
- [ ] 5.4 Portfolio PR review, secrets, deployment

## Acceptance criteria

Sending limits implemented and tested; concurrent requests cannot exceed strict allowances;
idempotency intact; packed SDK works against the real local API end to end; existing security
guarantees intact; CI green; portfolio migration prepared; remaining owner-gated steps listed.
