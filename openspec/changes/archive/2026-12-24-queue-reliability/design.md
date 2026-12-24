## Context

Cloudflare Queues are at-least-once: a message can be delivered more than once, concurrently, or be
dropped after `max_retries` when no DLQ exists ("Messages that reach the configured maximum retries
will be deleted", developers.cloudflare.com/queues/configuration/batching-retries). D1 `batch()`
"runs the statements in order in one SQLite transaction and commits them together; if a statement
fails … none of the changes take effect" (D1 Worker API docs); a guarded `UPDATE` that matches no rows
does not abort the batch. Cloudflare Email Service `send()` documents **no idempotency key, no
deduplication, and no error code that guarantees "not accepted"** (Workers API error codes page).

## Delivery guarantees Andersend can and cannot give

| Boundary         | Guarantee                                                                                                                                                                                                                 |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| HTTP 202         | The email, its `queued` event and a publish intent are durably stored (one transaction). Not provider acceptance, not delivery.                                                                                           |
| Accepted → queue | **At-least-once**: the intent is retried until published or exhausted (then the email is `failed`, `dispatch_exhausted`, nothing was sent). Duplicate publication is possible and harmless.                               |
| Queue → provider | **At-most-one provider call per claim**; a claim is only reused when it provably never started a send. Across attempts: at most `maxSendAttempts` (3) calls, and only after a _confirmed-retryable_ rejection.            |
| Provider outcome | `sent` = provider accepted. `failed` = provider (or policy) definitively did not accept. `delivery_unknown` = we cannot tell; it is never retried automatically and never reported as failed.                             |
| End to end       | **Not exactly-once.** A message can be sent twice only if an operator explicitly chooses `resend` for a `delivery_unknown` email, or if the provider reports a retryable rate-limit rejection after in fact accepting it. |
| Idempotency      | Same project + key + equivalent request → same email id, one logical send. It protects the _Andersend API_; it does not make the provider idempotent.                                                                     |

## Decisions

### D1. Transactional outbox in D1 (not "send then insert", not a distributed transaction)

`acceptEmail` is one `db.batch([insert email, insert event, insert dispatch])`. Queue publication is
**outside** that transaction by necessity. After the commit the Worker leases the intent and calls
`EMAIL_QUEUE.send`; on success it marks it `dispatched` (guarded by its lease token). Crash windows:

- before commit → nothing exists (client retries with the same key);
- commit, before publish → intent pending → cron publishes it;
- publish, before `markDispatched` → intent re-published after the lease → duplicate message,
  neutralised by the processing claim.

Alternatives rejected: Queue-first (can publish a job for an email that never committed); Durable
Objects / separate service / Redis (extra infrastructure, forbidden by scope).

Dispatcher: cron `* * * * *`; each run leases ≤ 25 due rows with one `UPDATE … WHERE id IN (SELECT … LIMIT n) RETURNING`
(lease 60 s), so concurrent runs never share a row. Backoff `min(300 s, 5 s · 2^attempts)`, max 8
attempts, then the intent is `exhausted` and the email `failed` (`dispatch_exhausted`) in one
transaction. Truthful because nothing was ever sent.

### D2. Idempotency

The unique partial index `(project_id, idempotency_key)` is the only arbiter. Acceptance catches a
failed batch, re-reads by key and returns the winner (or 409). Replays are served from the stored row:
**no template lookup, no re-render, no re-queue**.

**Request equivalence** (fingerprint input, `lib/idempotency.ts`): effective sender (omitted `from` ==
explicit default), recipient _sets_ (order-insensitive; omitted `cc`/`bcc` == `[]`), `replyTo`,
`subject`, `html`, `text` as supplied, and for templates the **slug + supplied variables** – never
the template's stored content or rendered output. Consequences: editing a template between retries
is not a conflict (the original snapshot is kept); changing variables is. Fingerprint =
`HMAC-SHA256(IDEMPOTENCY_FINGERPRINT_KEY, projectId + canonical JSON)`; nothing reversible and no
guessable hash of low-entropy content is stored. Production requires the secret for _keyed_
requests (503 otherwise); non-production uses a fixed dev key.

**Legacy rows** (no fingerprint) are treated as replays: the original id is returned, never a second
send, even if the body differs (cannot be compared safely). Conflict responses carry a fixed message
only.

`Idempotency-Key`: 1–255 visible ASCII characters, no spaces (`isValidIdempotencyKey`, shared by API
and SDK). An empty/invalid header is `422 validation_error` (previously an empty header was stored).

### D3. Atomic claims with ownership tokens

```text
claim:  UPDATE emails SET status='processing', processing_token=?, lease_expires_at=?, claim_count+1
        WHERE id=? AND project_id=? AND status='queued' AND (next_attempt_at IS NULL OR <= now)
          AND claim_count < max  RETURNING …            -- conditional event INSERT in the same batch
```

All later transitions are `[conditional event INSERT, guarded UPDATE]` batches whose guard is
`status='processing' AND processing_token IS ?`. A stale worker (token replaced by the reconciler)
changes nothing; the event is inserted only if the status change applies, so lifecycle events cannot
duplicate. `markSendStarted` additionally requires an unexpired lease. email-core only sees the
`EmailProcessingStore` port; the SQL lives in `packages/database` and is tested against Miniflare D1.

### D4. Interrupted processing — recovery per failure boundary

| Boundary                                           | State left behind                          | Recovery                                                                                   |
| -------------------------------------------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------ |
| A. before the claim (message lost / consumer died) | `queued`, no live message                  | Queue retry (storage error) or reconciler re-publishes (`redispatch`, ≤ 5 intents / email) |
| B. claimed, before `send_started_at`               | `processing`, `send_started_at NULL`       | Lease expiry → back to `queued` + intent (`claim_released`); ≤ 10 claims then `failed`     |
| C. during the provider call                        | `processing`, `send_started_at` set        | Lease expiry → `delivery_unknown`. Never retried                                           |
| D. provider accepted, outcome write fails          | `processing`, `send_started_at` set        | In-process re-attempts of the write only (3); then left to C → `delivery_unknown`; logged  |
| E. status committed, ack fails / event write fails | terminal status (event commits atomically) | Redelivery → `skipped_already_processed`                                                   |

### D5. New public status `delivery_unknown`

Keeping an ambiguous email as `processing` would report an in-flight state forever; `failed` would
claim a confirmed non-delivery we cannot prove. Additive: new status + events `delivery_unknown`,
`retry_scheduled`; dashboard badge/filter/detail, stats (counted in neither sent nor failed),
smoke test (terminal, own exit code). Internal metadata (token, lease, counters, fingerprint) stays
in columns that no API response selects. Operator resolution events carry `source: "operator"`.

### D6. Provider error classification and retries

`EmailProviderError.classification`: `permanent`, `configuration`, `retryable`, `unknown` (default
for anything unrecognised, any non-coded exception, timeouts, malformed responses). Only
`retryable` is replayed, and only `E_EMAIL_SENDING_NOT_READY` (documented "Retry the send later") and
`E_RATE_LIMIT_EXCEEDED` (limiter rejection; the one judgement call, residual duplicate risk bounded
by the attempt cap) qualify. `E_INTERNAL_SERVER_ERROR` is `unknown` (a server fault can follow
acceptance). Timeout (25 s) → `unknown`.

Retry = durable: `scheduleRetry` returns the email to `queued` with `next_attempt_at` and writes a
delayed outbox row; the consumer **acks** the current message. Queue-level `message.retry()` is used
only for storage failures before a send started. So the per-email worst case is: provider calls ≤ 3;
queue deliveries per intent ≤ `max_retries` + 1; and a message dropped by Queues is recovered from
state by the reconciler. No DLQ is required (recovery is state-based), and none is provisioned.
Backoff 30 s, 60 s (cap 15 min).

### D7. Operator workflow

`pnpm queue:recovery inspect --project <slug> [--remote]` (read-only; IDs, statuses, counters,
sanitised codes only) and `resolve --project <slug> --email <id> --outcome sent|failed|resend`
(dry-run unless `--apply`; `resend` additionally needs `--accept-duplicate-risk`; remote needs
`--remote`). Statements are guarded on `status='delivery_unknown'` and project, written atomically
with an event. Authorization is possession of Cloudflare credentials for the D1 database (the same
trust as `pnpm api-key:create`); there is no HTTP surface.

## Reproduced problems (against main a982591, before the fix)

Reproduction tests (kept as regressions in `apps/api/test/*.test.ts` and
`packages/email-core/src/processing-service.test.ts`) were first run against unmodified `main`:
see "Verification log" in `tasks.md` for the observed failures.

## Migration and compatibility

`0007_queue_reliability.sql` is additive (nullable/defaulted columns, new table, partial indexes) and
backward compatible with the previous Worker code. Rollout order and legacy handling:

1. Backup/export is optional (additive), but `pnpm db:migrate:remote` needs **explicit owner
   authorization**; this change never runs it.
2. Migrate, set `IDEMPOTENCY_FINGERPRINT_KEY`, deploy the Worker (cron trigger arrives with it).
3. Between 1 and 2 the old Worker still works. Emails it accepts have no outbox row and are recovered
   by the reconciler (`redispatch`) if their queue message is lost.
4. Legacy `processing` rows get a 15-minute grace lease and `claim_count = 0`; the reconciler marks
   them `delivery_unknown` (never re-queued) because it cannot prove nothing was sent.
5. Mixed old/new consumers during the deploy window: the old consumer still uses read-then-update.
   To avoid a double send on the few in-flight messages, deploy while the queue is quiet (check
   `/health` and the queue backlog); the window is the Worker version rollout (seconds).
6. Rollback: redeploy the previous Worker; the extra columns/table are ignored. `delivery_unknown`
   rows would be unknown statuses to the old dashboard, so resolve them first.

## Risks / Trade-offs

- A real send plus a lost outcome write is `delivery_unknown`, not `sent`: honest but needs an
  operator (or later delivery webhooks) to resolve.
- Per-send D1 writes rise from 3 to ~5 (claim batch, send-started, outcome batch). Acceptable at this
  volume.
- Cron-based recovery granularity is 1 minute; an accepted email may wait that long if the first
  publish failed.
- Retry on `E_RATE_LIMIT_EXCEEDED` has residual duplicate risk (documented above).
