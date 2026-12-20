## Audit: the sending boundary before this change

| Boundary                                   | Existing protection                                   | Gap                                          |
| ------------------------------------------ | ----------------------------------------------------- | -------------------------------------------- |
| `authMiddleware` (prefix lookup + SHA-256) | invalid/revoked/dev-in-prod keys -> 401               | unauthenticated floods cost a D1 read        |
| `requireScope("emails:send")`              | least-privilege sender keys                           | none for volume                              |
| Body validation (zod)                      | recipients, size limits of the contract               | cost incurred before any volume decision     |
| Sender policy (`ALLOWED_SENDERS`)          | `from` allow-list                                     | none for volume                              |
| Idempotency (PR #8)                        | one logical email per (project, key); 409 on conflict | does not bound _distinct_ keys               |
| Outbox + queue (PR #8)                     | durable, at-most-one provider call per email          | unlimited accepted emails -> unlimited sends |
| Expiry/retention (PR #10)                  | bounded lifetime/content                              | not volume                                   |
| Cloudflare Email Sending quota             | provider-side                                         | consumed by any valid key without bound      |

A valid key could therefore consume: **Email Sending quota** (unbounded accepted emails), **D1**
(rows per accepted email plus events/dispatches), **Queue** messages, and **Worker time** (every
request, including 422s and replays). Idempotency bounds repeats of one message, not distinct
messages; nothing bounded the rate.

## Decision: strict D1 counters, not Cloudflare's rate-limit binding

Verified against Cloudflare's Workers "Rate Limiting" binding documentation: its limits are
**approximate, per Cloudflare location, requests may exceed the threshold while counts propagate**,
and periods are only 10 or 60 seconds. That is a fine abuse brake but cannot express "at most 100
accepted emails per day per key" and must never be described as a strict global quota. Andersend
already commits every accepted email in one D1 transaction, and D1 serialises writers, so the
simplest _strict_ design is a counter table in the same database:

```sql
send_allowance_counters(scope, bucket, window_start, count, max_count,
                        CHECK (count <= max_count), PRIMARY KEY (scope, bucket, window_start))
```

An increment is `INSERT ... ON CONFLICT DO UPDATE SET count = count + 1, max_count = excluded.max_count`.
Exceeding the limit violates the CHECK, which aborts the statement - and, inside a D1 batch, the
whole transaction. There is no read-then-write gap, so concurrent requests cannot overshoot.

- **Request level** (`req-minute`, per key): consumed by a middleware after authentication and
  authorization, before body parsing; covers valid sends, replays, conflicts and malformed bodies.
  A rejected request does not increment the counter (the statement failed), so a flood of 429s
  causes no counter growth.
- **Accepted-email level** (`email-hour`, `email-day` per key; `email-day` per project): the
  statements are prepended to `acceptEmail`'s batch. If any is exhausted the email, its event and
  its outbox row roll back with it, and the other counters are untouched (all-or-nothing). Replays
  are answered before this point and never consume it. If a concurrent request with the same
  idempotency key wins the unique index, this request's batch rolls back too, so it costs nothing.
- **Failure handling**: a counter-store error on the request path -> 503 `provider_unavailable`
  ("Sending is temporarily unavailable"), nothing accepted. On the acceptance path a failed batch is
  classified by reading the counters: exhausted -> 429, otherwise the original error surfaces as
  the existing sanitized 500. The limiter never degrades to "unlimited".
- **Windows** are fixed (minute/hour/day, UTC-aligned). Honest limitation: across a window boundary a
  caller can use up to twice the limit within a short span. `Retry-After` is the exact number of
  seconds until the exhausted window ends (the maximum when several are exhausted).
- **Identity**: `key:<api_keys.id>` and `project:<projects.id>`. Raw keys, hashes, addresses and
  content never enter the table. The local env dev key (no id) uses `key:dev-<project>`.
- **Configuration**: `SEND_LIMIT_REQUESTS_PER_MINUTE`, `SEND_LIMIT_EMAILS_PER_HOUR`,
  `SEND_LIMIT_EMAILS_PER_DAY`, `SEND_LIMIT_PROJECT_EMAILS_PER_DAY` (positive integers <= 1,000,000).
  A missing or malformed value yields the built-in default (30 / 20 / 100 / 200), never
  "unlimited". Per-key overrides live in nullable `api_keys.limit_*` columns and can lower or raise
  the key's own limits but never the project aggregate. There is deliberately no "off" switch.
- **Retention**: windows end, rows do not; the scheduled maintenance pass deletes rows older than two
  days in bounded batches (`purgeExpiredAllowances`, `LIMIT` via rowid subquery) and logs failures
  without failing the pass.

### Idempotency interaction

| Request                                    | Request limit | Email allowance                                          |
| ------------------------------------------ | ------------- | -------------------------------------------------------- |
| New logical email                          | 1 unit        | 1 unit each, atomic with acceptance                      |
| Equivalent replay (same key + fingerprint) | 1 unit        | none; original id returned (202 + `Idempotent-Replayed`) |
| Same key, different payload                | 1 unit        | none; 409 `conflict`                                     |
| Concurrent identical requests              | 1 each        | exactly 1 in total (losers roll back)                    |

An exhausted allowance never turns a legitimate retry of an accepted email into a failure.

### What is intentionally NOT done

- Unauthenticated floods (invalid keys) are not counted by Andersend: counting by IP or by
  presented key would need trusted client identity and unbounded cardinality. Use Cloudflare edge
  rules (WAF rate-limiting rules on `api.mail.andersseen.dev`) as an optional hardening step.
- No per-recipient limits, no dynamic/burst token buckets, no billing plans.

## Abuse threat model

| Threat                                              | Mitigation                                                                                    | Residual                                  |
| --------------------------------------------------- | --------------------------------------------------------------------------------------------- | ----------------------------------------- |
| Leaked sender key used to mass-mail                 | key-level hour/day allowance + project aggregate; revoke the key                              | up to the allowance can still be sent     |
| Consumer bug looping on send                        | per-minute request limit, 429 + Retry-After, idempotency                                      | allowance burned until window end         |
| Public form spammed -> consumer forwards everything | defence belongs to the consumer's form (rate limit, honeypot); Andersend's limit is secondary | see portfolio guide                       |
| Parallel requests racing the allowance              | atomic CHECK-guarded counters in the acceptance transaction                                   | none (strict)                             |
| Retries/replays exhausting the allowance            | replays consume no email allowance                                                            | replays still cost request units          |
| Counter growth (cardinality DoS)                    | only authenticated keys create rows; bounded cleanup; 3 rows/send max                         | few rows per active key per day           |
| Limiter outage -> unlimited sending                 | fail closed (503), no "off" mode                                                              | availability depends on D1 (already true) |
| Information leak through counters/errors            | internal ids only; fixed messages; details name the limit kind only                           | none                                      |
| Cross-project interference                          | scopes include key/project ids; project A cannot consume project B's allowance                | project aggregate is per project          |

## Consumer onboarding contract

One **project per application** (`portfolio`, `estetica-pm`, `forgecms-auth`), one **sender-preset
key per project/environment** (`emails:send`, `emails:status`), never the dev key, never an admin
key shared across applications. The key lives only in the consumer's server-side secret store. The
consumer chooses a stable submission-level `idempotencyKey`, treats `202` as "accepted for
processing" (not inbox delivery), treats `429` as "retry later at the caller's discretion", and
never falls back to a second provider after a timeout. Detailed workflow:
`docs/consumer-onboarding.md`.

## Integration test strategy

Layers: (1) Workers-pool API tests (`apps/api/test/send-limits.test.ts`) with deterministic
concurrency (`Promise.all` on real D1), independence, replay, expiry/cleanup, outage; (2) SDK unit
regression on the real 429 envelope; (3) **real-stack** run: packed tarball -> `npm install` into an
isolated project -> real HTTP -> `wrangler dev` (local D1 + Queue + mock provider). It asserts
acceptance, queue processing, stable ids on retry, 409, provider failure, sensitive content erasure,
401/403, strict allowance with `Retry-After`, **no SDK auto-retry** (a counting proxy sees exactly
one POST per call) and an **ambiguous timeout** (a delaying proxy loses the response; the retry with
the same key resolves to the same single email), then inspects D1 for persistence/outbox/counters.
Sensitive-message _expiry_ of a never-delivered message is covered by `expiry.test.ts` (it needs a
stalled queue, which the real-stack harness does not simulate).

## Rollout and rollback

Owner-gated, in order: migrations 0007 -> 0008 -> **0009** (additive), deploy with
`IDEMPOTENCY_FINGERPRINT_KEY`, verify `/health` readiness, create the consumer project + sender key,
set limits, authorized smoke send, inbox confirmation. An _old_ Worker keeps working against the new
schema (it ignores the counters and does not limit). **Rollback**: redeploy the previous Worker
version (counters are inert); `api-key:scopes`/revocation to cut a consumer; raise limits with
`api-key:limits` or the `SEND_LIMIT_*` vars instead of removing enforcement. Consumer-side rollback
(portfolio provider switch) is in `docs/consumer-integration-portfolio.md`.
