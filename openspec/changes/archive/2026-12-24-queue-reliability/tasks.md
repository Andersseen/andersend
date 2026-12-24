## 1. Repository and analysis

- [x] 1.1 Sync `main` (a982591 / a9825916), branch `feat/queue-reliability`, read docs and code
- [x] 1.2 Verify D1 batch, Queues retry/DLQ and Email Service error semantics against current docs

## 2. Reproduce

- [x] 2.1 Reproduction tests against unmodified `main` (see Verification log)

## 3. Schema and repositories

- [x] 3.1 Migration `0007_queue_reliability.sql`
- [x] 3.2 `acceptEmail`, idempotency lookup, outbox lease/mark/fail repositories
- [x] 3.3 Atomic claim and ownership-guarded transitions; reconciler; stale-queued redispatch
- [x] 3.4 Recovery report + resolve statement builders

## 4. email-core

- [x] 4.1 Error classification; Cloudflare error map
- [x] 4.2 New processing service and store port (claim / send-started / outcome writes)

## 5. API

- [x] 5.1 Idempotency validation, fingerprinting, replay/409 (route)
- [x] 5.2 Dispatcher, cron handler, wrangler triggers
- [x] 5.3 Queue consumer using the new service

## 6. Contracts, SDK, dashboard, smoke

- [x] 6.1 `delivery_unknown` status, new event types, shared key validator, SDK use
- [x] 6.2 Dashboard badge/filters/detail; stats; smoke-test status handling

## 7. Operator tooling

- [x] 7.1 `pnpm queue:recovery` (inspect / resolve, dry-run by default)

## 8. Tests

- [x] 8.1 HTTP idempotency, outbox, processing, recovery, security, migration upgrade tests

## 9. Docs and verification

- [x] 9.1 README, ARCHITECTURE, STATE, ROADMAP, context, runbook, AGENTS
- [x] 9.2 Full local verification (see log); PR opened, not merged

## Verification log

Reproduction on unmodified `main` (a982591), via throwaway tests in a temporary worktree:

- Concurrent same-key requests → `[202, 500]` (loser hit the unique index, `D1_ERROR … UNIQUE`).
- Same key, different payload → `202` (silently returns the first email).
- One message delivered three times concurrently → events `processing ×3, delivered ×3` (three sends).
- Email left in `processing`, message redelivered → stays `processing` (stranded forever).
- Provider accepts, `markSucceeded` throws → `markFailed` + `failed` event (accepted mail recorded as failed).
- (#1 insert/event/queue as independent operations is structural; covered by the atomic-acceptance test.)

Local verification on the branch (2026-12-18): `pnpm format:check`, `pnpm lint`, `pnpm typecheck`,
`pnpm test` (contracts 37, email-core 42, sdk 34, database 22, api 132, dashboard, templates),
`pnpm build`, `pnpm test:e2e` (1 passed), `wrangler deploy --env production --dry-run`,
`openspec validate queue-reliability --strict` (1.7.0), `pnpm email:smoke` against local `wrangler dev`
(mock): PASS, and `pnpm queue:recovery inspect` locally. Not run: `pnpm install --frozen-lockfile`
(the working tree's uncommitted `.npmrc` points pnpm at an unavailable `/Volumes` store; the lockfile
is unchanged), anything against Cloudflare production.
