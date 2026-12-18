## Context

The previous increments made delivery reliable. This one makes the data it carries safe: who may do
what (authorization), what is stored and shown (sensitive content), how long it stays (retention),
and what a failure can reveal (errors/logs). Scope is a **personal** transactional service: one
owner, a handful of server-side consumers, no enterprise IAM.

## Reproduced problems (against `main` 87061e2)

| #   | Problem                                                                                                                           | Evidence                                                         |
| --- | --------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| R1  | A minted consumer key reaches `/v1/api-keys`, `/v1/stats`, `/v1/templates` (incl. `DELETE`) and `GET /v1/emails`                  | throw-away test: every status ≠ 403                              |
| R2  | A one-time code is returned by `GET /v1/emails/:id` (`text`, `html`, `subject`) and found by `GET /v1/emails?q=<code>`            | throw-away test: body contained the code; list had hits          |
| R3  | The global error handler logs the raw exception message (and stack): a D1 error carrying recipient + code reached `console.error` | throw-away test: captured log contained the code and the address |
| R4  | Malformed JSON → HTTP 500 `internal_error`                                                                                        | throw-away test: status 500                                      |
| R5  | No schema concept of deadline or erased content (`expires_at`, `content_state` absent)                                            | throw-away test: columns absent                                  |

The throw-away tests ran against an unmodified checkout (stash/restore) and were not committed; the
permanent regression tests are `authorization`, `sensitive-data`, `expiry`, `retention` and
`migration-0008` under `apps/api/test/`.

## Threat model (practical, not exhaustive)

| Asset                       | Threat                                                     | Mitigation in this change                                                                                                    |
| --------------------------- | ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Auth codes / recovery links | A leaked or over-privileged consumer key reads them        | Sender preset has no read scope; sensitive content is unreadable by **any** scope; content filtered in SQL, not in the route |
|                             | Read via list, detail, events, stats, search, errors, logs | Metadata-only selects, subject hidden + unsearchable for sensitive, event payload allow-list, sanitized errors/logs          |
|                             | A delayed/retried/recovered message delivers a dead code   | Deadline enforced at claim, send marker, retry, reconciliation, re-dispatch and operator resend                              |
|                             | Content lingers in D1 / backups                            | Erased in the settling transaction; retention sweeps; backups documented as out of reach (see limitations)                   |
| API keys                    | Key reuse across purposes; unneeded power                  | Per-key scopes, least-privilege default and migration; owner-only tooling; no HTTP key management                            |
| Project data                | Cross-project access                                       | Unchanged project-scoped queries; project and scopes come only from the authenticated key (never from the request)           |
| Idempotency records         | Fingerprint guessing of low-entropy codes                  | Unchanged HMAC under a server secret; policy fields only extend the canonical form when set                                  |
| Operator actions            | Replaying an expired/purged/sensitive message              | `resend` is guarded in SQL on content, expiry and sensitivity; CLI preflight explains refusals                               |
| Static dashboard            | Embedded production key; hostile HTML in a stored body     | Production bundle never takes a key from the environment; preview in `sandbox=""` iframe with a deny-all CSP                 |

Out of scope threats: compromise of the Cloudflare account, of the Worker runtime or of the provider;
DoS/rate limiting; inbox-side exposure (the recipient mailbox); backups/snapshots (Cloudflare's).

## Authorization matrix

`✓` = the scope is required; any other route returns `403 forbidden`; invalid/revoked credentials `401`.

| Route                                            | Scope             | sender | reader | admin | dev key |
| ------------------------------------------------ | ----------------- | :----: | :----: | :---: | :-----: |
| `POST /v1/emails` (+ idempotent replay)          | `emails:send`     |   ✓    |        |   ✓   |    ✓    |
| `GET /v1/emails/:id/status`                      | `emails:status`   |   ✓    |   ✓    |   ✓   |    ✓    |
| `GET /v1/emails`, `/:id`, `/:id/events`          | `emails:read`     |        |   ✓    |   ✓   |    ✓    |
| `GET /v1/emails/:id/content`                     | `emails:content`  |        |        |   ✓   |    ✓    |
| `GET /v1/templates`, `/:id`, `POST /:id/preview` | `templates:read`  |        |   ✓    |   ✓   |    ✓    |
| `POST/PUT/DELETE /v1/templates…`                 | `templates:write` |        |        |   ✓   |    ✓    |
| `GET /v1/api-keys`                               | `api-keys:read`   |        |        |   ✓   |    ✓    |
| `GET /v1/stats`                                  | `stats:read`      |        |   ✓    |   ✓   |    ✓    |
| `POST /v1/dev/reset` (404 in production)         | `dev:reset`       |        |        |       |    ✓    |
| `GET /health`                                    | none (public)     |   ✓    |   ✓    |   ✓   |    ✓    |

Recovery, retention dry-run, key creation and re-scoping are **CLI-only** (Cloudflare credentials =
authorization); no HTTP surface exists for them. Even `emails:content` never returns the content of a
sensitive or purged message.

## Decisions

### D1. Scopes: flat strings, stored on the key, enforced by one middleware

`api_keys.scopes` holds a JSON array. The vocabulary is nine strings; a coarser model would force
`emails:send` keys to read history, and a finer one (per template, per field) is IAM we do not need.
`requireScope(...)` runs after authentication and **before** validation, requires _all_ listed
scopes, and tags itself so a test proves every `/v1` route is guarded. Authentication resolves
`{ projectId, apiKeyId, scopes }` from storage into `c.var.auth`; nothing in the request (query,
header, body) can change identity or permissions.

Fail-closed parsing (`parseStoredScopes`): unknown strings and wrong types are dropped; unparseable or
non-array metadata → no scopes; only `NULL` (key predates scopes) maps to the `sender` preset. The
dev key (`ANDERSEND_API_KEY`) and the seeded `and_dev_` key hold every scope **outside production**
(production still refuses both).

Rejected: reading scopes from a JWT/claims (no token service), wildcard scopes (`emails:*` is a typo
magnet), roles table (extra join for nine strings).

### D2. Migration of existing keys (explicit, least privilege)

| Existing key                                        | After migration 0008                                                                           |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Production consumer (e.g. `falcotech`)              | `["emails:send","emails:status"]` (still sends; can no longer read history)                    |
| Owner/operator key                                  | **Same sender preset.** Upgrade explicitly: `pnpm api-key:scopes set … --preset admin --apply` |
| Revoked key                                         | Backfilled identically; stays revoked (`revoked_at` untouched)                                 |
| Seeded `and_dev_` key                               | Full scope list (local dashboard workflow); refused in production                              |
| Key created later by old tooling (`scopes IS NULL`) | Runtime treats `NULL` as `sender`                                                              |
| Corrupt/unknown metadata                            | No access (403) until fixed with `api-key:scopes`                                              |

Compatibility cost: anything that used a consumer key to read emails back (`GET /v1/emails/:id`)
stops working until the owner grants `emails:read`/`emails:content`. Known consumers only send.

### D3. Sensitive messages: explicit flag, structural protection

No content sniffing (unreliable). The consumer sets `sensitive: true`; effects:
(a) variables are never persisted (codes live there; the rendered body is what delivery needs),
(b) `subject` is returned as `null` and excluded from search, (c) content endpoints return
`contentState: "sensitive"` with null fields **because the SQL never selects them**, regardless of
scope, (d) a deadline always exists (default 900 s, max 86 400 s), (e) content is erased in the
settling transaction. Protection is data-layer, never dashboard-only.

`delivery_unknown` + sensitive → content erased immediately and the message is **not resendable**: a
user simply requests a new code. This is stricter than the "expired" rule on purpose.

Residual exposure (documented, accepted): while a sensitive message is `queued`/`processing` its
rendered content sits in D1 and in the Worker's memory, and it is handed to Cloudflare Email
Service in plaintext. Application-level encryption of queued content is a possible later increment.

### D4. Expiry enforcement points (single source of truth: `expires_at`, injectable clock)

| Point                            | Behaviour                                                                                         |
| -------------------------------- | ------------------------------------------------------------------------------------------------- |
| Claim (`claimEmail` guard)       | Expired/purged rows are not claimable; the consumer then fails the row `message_expired`          |
| Before the send marker (service) | `now ≥ expiresAt` → `completeExpired`, **no provider call**                                       |
| Send marker (SQL guard)          | `markSendStarted` refuses an expired deadline in the same statement                               |
| Retry scheduling                 | A retry that could only run at/after the deadline is not scheduled → failed `message_expired`     |
| Maintenance                      | `expireDueEmails` fails due queued rows (indexed); `redispatchStaleQueued` ignores expired/purged |
| Stale claim, send never started  | Past deadline → failed `message_expired` instead of re-queue                                      |
| Stale claim, send started        | **Unchanged: `delivery_unknown`** (an expired lease is not evidence of failure)                   |
| Operator `resend`                | SQL guard: content stored, not sensitive, not expired; CLI preflight prints the reason            |

Preserved distinction: _confirmed not sent_ → `failed` (`message_expired`: no provider call was ever
started, or the last call was a confirmed rejection); _accepted_ → `sent`; _ambiguous_ →
`delivery_unknown`, never failed and never auto-resent. The residual race (deadline passes between
the send marker and the provider call) is microseconds and documented.

### D5. Read contracts

`emailResponse` = operational metadata (no `html`/`text`/`variables`/`idempotencyKey`);
`emailStatusResponse` = lifecycle only; `emailContentResponse` = content of non-sensitive stored
messages. The select list (`SELECT_EMAIL_COLUMNS`) does not contain body columns, so no code path
built on it can leak them; the subject is nulled by a SQL `CASE`. Event payloads pass an allow-list
(`code`, `reason`, `source`, `attempt`, `retryAt`, `providerMessageId`, ≤ 200 chars). All `/v1`
responses carry `Cache-Control: private, no-store`.

### D6. Error and log hygiene

One error handler; unexpected errors log `{requestId, projectId, operation: METHOD routePattern,
errorCode, errorName}` and return a fixed envelope. Validation issues are reduced to `{path, code,
message}`. `HTTPException` (e.g. malformed JSON) maps to a fixed 422. The queue consumer, dispatcher
and retention pass already log names only; tests capture real console output and serialized
responses.

### D7. Retention lifecycle

```text
accepted ──► queued ⇄ processing ──► sent | delivered | failed | delivery_unknown  (settled)
   │            │                           │
   │ content    │ content REQUIRED          ├─ sensitive: content erased in the settling transaction
   │ stored     │ (never purged)            ├─ regular:   content erased  contentDays after settling
   │            │                           └─ recipients erased recipientDays after settling, only once content is gone
   └─ expiry: queued past deadline → failed message_expired (content erased if sensitive)
record deletion: NOT automated (the row is the idempotency record); owner SQL, documented
```

Categories: _content needed to send_ (queued/processing: never touched); _troubleshooting content_
(settled regular: `RETENTION_CONTENT_DAYS`, default 30); _sensitive content_ (until settled);
_recipient metadata_ (`RETENTION_RECIPIENT_DAYS`, default 90, 0 = keep, never shorter than content);
_lifecycle metadata_ (id, status, timestamps, codes, provider message id, project, idempotency key and
HMAC fingerprint: kept); _error details_ (fixed strings and codes only: kept); _events_ (payload
allow-list: kept, plus `content_purged`). No copy of erased content exists in outbox, events or any
other table (verified by test). Backups, D1 Time Travel and snapshots are Cloudflare's and are **not**
erased immediately; this change does not claim physical erasure there.

Maintenance (existing cron, no new system): each category is one D1 batch `[event INSERT…SELECT,
UPDATE]` driven by the same `INDEXED BY` partial index + `LIMIT 50` subquery and re-checking its guard
inside the transaction (state-guarded, idempotent, safe under overlapping runs, never touches
`processing`). `RETENTION_MODE=report` (the **production default** shipped here) only counts and logs
eligible rows (sampled every 15 min); `enforce` deletes. Unrecognised mode → `report`.

### D8. Idempotency compatibility

The canonical request gains `sensitive` / `expiresInSeconds` only when set (`sensitive:true`,
explicit seconds). Requests that predate or ignore the policy produce byte-identical canonical
strings, so stored fingerprints still match (frozen-string test). A purged message replays with the
same id; nothing is re-rendered or re-queued; a conflicting payload still returns 409. Idempotency
key and fingerprint are kept after purge.

### D9. Deployment order

1. Migration 0008 (additive; old Worker ignores it but also does not enforce scopes/expiry).
2. Deploy the Worker (new Worker requires the columns; deploying it before migrating fails reads).
3. Owner upgrades keys that truly need more than send/status.
4. Review `RETENTION_MODE=report` counts, then set `enforce`.

The manual deployment workflow already migrates before deploying and checks for no queued/processing
mail; it needs no change. Remote migration, key changes and the production flip are owner actions.

## Alternatives considered

- Redact in the dashboard only: rejected (data still served by the API).
- Encrypt sensitive content at rest: later increment; does not remove the need for the other controls.
- Detect codes automatically in bodies: unreliable; explicit contract instead.
- A separate retention service/cron: forbidden by scope; the existing cron suffices.
- Hard-deleting settled rows: breaks idempotency and accounting; recipients/content are erased instead.

## Risks / Trade-offs

- Breaking read contract for list/detail (mitigated: pre-1.0, owner-run consumers, documented).
- Retention backlog on first `enforce`: bounded (50 rows/category/minute); report mode shows the size.
- `INDEXED BY` couples two queries to index names (they fail loudly if a migration is missing, which
  the deployment order prevents; covered by tests).
- A sensitive message that ends `delivery_unknown` cannot be resent (by design).
