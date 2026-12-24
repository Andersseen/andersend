## Why

PR #7 made the send path fail closed, but the pipeline behind `POST /v1/emails` can still lose,
duplicate or mis-report an email. These were reproduced against `main` (a982591) before any fix
(see `design.md` → "Reproduced problems"):

1. Email insert, event insert and `EMAIL_QUEUE.send` are three independent operations: a crash after
   the insert leaves a `queued` email nobody will ever process.
2. Idempotency is read-before-write: two concurrent requests with the same key both pass the read;
   the loser hits the unique index and returns HTTP 500 instead of the original id. A reused key with
   a different payload silently returns the first email.
3. `processEmailJob` reads the status, then updates it: two consumers handling duplicate messages
   both see `queued` and both call the provider.
4. A redelivery that finds the email already `processing` is skipped, so a consumer that died after
   the update leaves the email `processing` forever.
5. One `try/catch` wraps the provider call _and_ the persistence of its result: a D1 error after the
   provider accepted the message is recorded as a **failed** email with the provider-error path.

The platform now serves real consumers (a portfolio contact form, Estética PM through ForgeCMS), so
acceptance, dispatch, processing and recovery must have explicit, tested failure semantics.

## What Changes

- **Transactional outbox** (`email_dispatches`): email + first event + publish intent are written in
  one D1 batch (one SQLite transaction). The Worker publishes immediately; a cron-driven dispatcher
  drains pending intents in bounded, leased batches with backoff, and exhausts them visibly.
- **Race-safe idempotency**: unique index is the arbiter; losers re-read and return the original
  id. Keyed (HMAC) request fingerprints detect a key reused with a different logical request →
  `409 conflict`. One shared `Idempotency-Key` validator in `@andersseen/contracts` (API + SDK).
- **Atomic processing claims**: `queued → processing` is one conditional UPDATE ... RETURNING with an
  ownership token and lease; every later write is conditional on that token. A durable
  "send started" marker is written before the provider call.
- **Recovery**: a scheduled reconciler releases expired claims that never started sending, marks
  expired claims that did start as `delivery_unknown` (new public status, never auto-resent), and
  re-publishes `queued` emails whose queue message was lost.
- **Provider error classification** (`permanent | configuration | retryable | unknown`) and a bounded,
  backed-off application retry that only ever replays confirmed-not-accepted failures.
- **Outcome persistence separated from provider execution**: a storage failure after provider
  acceptance is never recorded as a provider failure.
- **Operator tooling**: `pnpm queue:recovery` (inspect / resolve), repository-owned, explicit and
  project-scoped; no public administrative endpoint.
- Migration `0007_queue_reliability.sql`, documentation, runbook rollout and recovery sections.

## Non-goals

Exactly-once external delivery (not achievable: see design), delivery/bounce webhooks, SDK
publication, dashboard auth, API-key lifecycle, retention of message bodies, billing, multi-tenancy,
campaigns, framework upgrades, automatic deploys or remote migrations, changes to consumer repos, a
Dead Letter Queue or any new Cloudflare resource, a public admin/replay endpoint.

## Capabilities

### New Capabilities

- `email-queue-reliability`: durable acceptance, idempotency semantics, atomic processing, error
  classification and recovery for the email pipeline.

### Modified Capabilities

- `POST /v1/emails` (HTTP 202 = durably accepted; 409 on conflicting idempotency payload; 422 on an
  invalid key).
- Email status lifecycle gains `delivery_unknown`; event types gain `retry_scheduled` and
  `delivery_unknown`.

## Impact

`packages/contracts` (status, events, idempotency validator), `packages/database` (migration 0007,
repositories), `packages/email-core` (error classes, processing service/port), `apps/api` (route,
queue consumer, dispatcher, cron, store), `packages/sdk` (shared validator), dashboard (badge, filters,
detail page), smoke test (new terminal statuses), docs. One additive migration; old Workers keep
working against the new schema.
