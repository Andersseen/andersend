# Production runbook

Scope: `apps/api` on Cloudflare (`andersend-api-production`, `https://api.mail.andersseen.dev`)
sending through Cloudflare Email Service. Every mutating step needs the owner, either directly or
through the manually triggered deployment workflow. Last reviewed: 2026-12-30.

## Manually triggered production deployment

The workflow [.github/workflows/deploy-api-production.yml](../.github/workflows/deploy-api-production.yml)
runs only from `main` when the owner explicitly checks the production confirmation input. It validates
the code, checks that no email is queued or processing, applies pending D1 migrations using Wrangler,
rechecks outstanding emails, deploys the Worker and verifies the public configuration readiness. Do
not dispatch it while applications are submitting or processing email. The database checks are a
guard, not a distributed lock.

Before the first run, configure the GitHub environment `api-production` with its secret
`CLOUDFLARE_API_DEPLOY_TOKEN` (an account-scoped token for deploying the API and applying D1
migrations). The existing `CLOUDFLARE_ACCOUNT_ID` repository secret is reused. Keep the token separate
from the dashboard and landing-page token. Configure the Worker secret
`IDEMPOTENCY_FINGERPRINT_KEY` separately using the steps below.

Review the pending migrations and ensure the intended production database, sending domain and
queue are configured before dispatching. The workflow never sends a real message. A green run
proves configuration readiness, not delivery; perform the inbox-confirmed smoke test below.

## Evidence legend

| Tag              | Meaning                                                                       |
| ---------------- | ----------------------------------------------------------------------------- |
| **[repo]**       | Configured in this repository (readable in git).                              |
| **[observed]**   | Seen remotely and non-mutatingly (public HTTP/DNS), dated. Not authoritative. |
| **[historical]** | Reported in STATE.md / past PRs; not re-verified.                             |
| **[owner]**      | Needs the owner's authenticated action in Cloudflare.                         |

## Current status

What is deployed and verified is in [STATE.md](../STATE.md). To see which commit is live and which
migrations are applied (read only, needs your Cloudflare session):

```bash
pnpm api:status
```

The commit is the tag that `pnpm deploy:api` writes on each version; an older deployment shows
"unknown". It is not in `/health` because the repository is public: the live commit would tell anyone
which known defects are still unfixed in production.

First real delivery confirmed on 2026-12-24: one message, in a Gmail inbox, with `spf=pass`, `dkim=pass`
and `dmarc=pass` for `andersseen.dev`. Repeat steps 7 and 8 below after changing the domain, the
provider or the account.

## Cloudflare requirements (from official docs, verify before acting)

Sources: [Send emails](https://developers.cloudflare.com/email-service/get-started/send-emails/),
[Domain configuration](https://developers.cloudflare.com/email-service/configuration/domains/),
[Send bindings](https://developers.cloudflare.com/email-service/configuration/send-bindings/),
[Workers API](https://developers.cloudflare.com/email-service/api/send-emails/workers-api/),
[Troubleshooting](https://developers.cloudflare.com/email-service/reference/troubleshooting/).

- Email Sending is **beta**. The sender domain must be onboarded on the **same account** as the
  Worker. Onboarding adds records (on a `cf-bounce` subdomain: MX, SPF; plus DKIM and DMARC) that
  Cloudflare generates — **copy them from the dashboard; never hand-write or overwrite existing
  SPF/DKIM/DMARC records.** If the root already has an SPF record, add the include to it rather
  than creating a second one.
- Plan: on **Workers Free**, only verified destination addresses can receive mail (others fail with
  `E_RECIPIENT_PLAN_RESTRICTED`); sending to arbitrary recipients needs **Workers Paid**. Check the
  current pricing page before upgrading — that is a billing decision for the owner.
- Deploying does not validate that `from` belongs to an onboarded domain; the error only appears at
  send time (`E_SENDER_DOMAIN_NOT_AVAILABLE`).
- DMARC: if Cloudflare is the only sender for the domain Cloudflare suggests `p=reject`; otherwise
  start at `p=none` and tighten later. The domain currently has `p=none` — leave it until delivery
  is proven.

## Owner steps for the first production send

1. **[owner]** Cloudflare dashboard → Email → Email Sending: confirm `andersseen.dev` is onboarded
   and shows verified/active (SPF, DKIM, DMARC green). If not, run
   `wrangler email sending enable andersseen.dev` (from `apps/api`) and publish exactly the
   records Cloudflare displays. Wait for propagation (minutes to 24 h).
2. **[owner]** Confirm the plan allows your test recipient (verified destination on Free; Paid
   otherwise).
3. Confirm sender config in `env.production`: `ALLOWED_SENDERS` must list the exact sender(s)
   (`no-reply@andersseen.dev` today) and include `DEFAULT_FROM`. Allowed in Andersend ≠ verified by
   Cloudflare. Optional defence in depth: add `allowed_sender_addresses` to the `send_email` binding.
4. **[owner]** Deploy this change: `pnpm db:migrate:remote` (no new migrations in this change; safe
   no-op) then `pnpm deploy:api`.
5. `curl https://api.mail.andersseen.dev/health` → expect `status: ok`,
   `readiness.configuration: valid`, `readiness.deliveryVerification: not_verified`.
   Any `readiness.issues` code means sending is refused (503) until fixed.
6. **[owner]** Use a production key (`pnpm api-key:create --name smoke --remote` mints a new one —
   or reuse `falcotech`). Never paste it in chat or commit it.
7. Run the smoke test (sends ONE real email):

   ```bash
   ANDERSEND_API_KEY=<key> pnpm email:smoke \
     --api-url https://api.mail.andersseen.dev --to <your inbox> --allow-production-send
   ```

   Exit codes: 0 provider acceptance, 1 usage/refused, 2 health/config, 3 auth, 4 provider failed,
   5 timeout, 6 unexpected/ambiguous. It never retries a send. On exit 5/6 do **not** just re-run:
   inspect `GET /v1/emails/<id>` and Worker logs first (or re-run with the printed
   `--idempotency-key`, which the API de-duplicates).

8. **Inbox confirmation (the real gate):** find the message whose subject contains the printed
   correlation id (`smoke-xxxxxxxx`), check spam, open "show original" and confirm
   `spf=pass`, `dkim=pass`, `dmarc=pass`. Only then record production delivery as verified in
   STATE.md.

## Status meanings

`queued` durably accepted by Andersend (HTTP 202), awaiting or retrying processing · `processing`
a consumer owns it · `sent` accepted by Cloudflare (`messageId` stored) · `delivered` independently
confirmed (only the mock provider sets it) · `failed` established failure
(the provider, or Andersend's own policy, definitively did not send it) · `delivery_unknown` the
provider call may or may not have been accepted; **not retried, not failed**, needs an operator.
Acceptance is never inbox delivery.

What the recipient's server did is in `delivery`, not in `status`: `deferred` (Cloudflare keeps
trying), `delivered`, `bounced`, `failed`, `rejected` or `complained`, per recipient, with the SMTP code.
Cloudflare itself stops sending to addresses that bounce for good or complain.

## Failure diagnosis

| Symptom                                                                                                 | Likely cause / action                                                                                                                                                                               |
| ------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/health` 503, `readiness.issues` non-empty                                                             | Fix the named config: `email_binding_missing`, `mock_provider_in_production`, `sender_policy_missing_in_production`, `default_from_not_allowed`, …                                                  |
| `POST /v1/emails` 503 `provider_unavailable`                                                            | Same as above (server logs carry `issues`).                                                                                                                                                         |
| `POST /v1/emails` 403                                                                                   | `from` not in `ALLOWED_SENDERS`.                                                                                                                                                                    |
| Email `failed`, `provider_misconfigured`                                                                | Config was invalid when the consumer ran; fix and send a **new** email (failed jobs are not replayed).                                                                                              |
| Email `failed`, `e_sender_domain_not_available` / `e_email_sending_not_ready` / `e_sender_not_verified` | Domain not onboarded/active, or binding sender allow-list mismatch (step 1/3).                                                                                                                      |
| Email `failed`, `e_recipient_plan_restricted` / `e_recipient_not_allowed`                               | Free plan or binding recipient restriction (step 2).                                                                                                                                                |
| Email `failed`, `e_rate_limit_exceeded`, `e_email_sending_not_ready`                                    | Retried automatically up to 3 provider calls (30 s, 60 s backoff); `failed` means all were rejected — resubmit later with a new key.                                                                |
| Email `failed`, `e_daily_limit_exceeded`                                                                | The daily quota was still spent after 48 hours of hourly tries, or the message would expire before the next one; resubmit. Before that the email stays `queued`, with the next try in its timeline. |
| Email `delivery_unknown`, `e_internal_server_error` / `cloudflare_send_failed` / `provider_timeout`     | Ambiguous: Cloudflare may have accepted it. Check the inbox / `providerMessageId` in the logs, then `pnpm queue:recovery resolve` (below).                                                          |
| Email `failed`, `dispatch_exhausted`                                                                    | The queue was unreachable for ~35 min of retries; nothing was sent. Resubmit.                                                                                                                       |
| Email `failed`, `processing_attempts_exhausted`                                                         | A consumer crashed ≥ 10 times before sending; nothing was sent. Investigate the Worker, then resubmit.                                                                                              |
| Email `sent`, `delivery` is `null`                                                                      | No event yet, or the subscription is off ([deployment.md](deployment.md#delivery-and-bounce-events)). The Worker's logs say "Dropping a delivery event" for one it could not attribute.             |
| Stuck `queued`                                                                                          | Normally self-heals within ~1–10 min via the cron dispatcher. If not: is the Cron Trigger deployed (`wrangler triggers`/dashboard)? run `inspect`.                                                  |
| Stuck `processing`                                                                                      | Lease (5 min) not yet expired, or the cron is not running. After expiry the reconciler re-queues (no send started) or marks `delivery_unknown`.                                                     |
| `sent` but nothing in inbox                                                                             | Check spam, suppression list, DMARC/DKIM alignment, recipient server. Andersend cannot see further.                                                                                                 |

Correlate in logs (`wrangler tail --env production --format json`): `requestId` (also returned in
error bodies) → `emailId` → "Processed email job" line with `outcome`, `errorCode`, `durationMs`.
Logs contain IDs and sanitized codes only — no recipients, subjects or bodies.

## Queue reliability: rollout (owner-gated)

Nothing below has been run against production by engineering. Order matters:

1. **Review** the PR; confirm the production `wrangler.jsonc` still points at the intended D1.
2. **Backup (recommended, optional for an additive migration):**
   `wrangler d1 export andersend-db --env production --remote --output backup.sql`.
3. **Migrate:** `pnpm db:migrate:remote` (applies `0007_queue_reliability.sql`: new columns, the
   `email_dispatches` table, indexes; legacy `processing` rows get a 15-minute grace lease). The
   migration is additive, so the **currently deployed Worker keeps working** after it.
4. **Secret:** `wrangler secret put IDEMPOTENCY_FINGERPRINT_KEY --env production` with a random
   value of ≥ 16 characters (`openssl rand -hex 32`). Without it, requests that send an
   `Idempotency-Key` get 503 `provider_unavailable`; keyless requests are unaffected.
5. **Deploy:** `pnpm deploy:api`. The deploy also installs the Cron Trigger (`* * * * *`) that runs
   the dispatcher/reconciler; verify it exists. Deploy while the queue is quiet: an old and a new
   consumer must not process the same message (the old one lacks atomic claims). A Worker version
   rollout is atomic per request, so the window is seconds.
6. **After deploy:** `curl https://api.mail.andersseen.dev/health`, then
   `pnpm queue:recovery inspect --project <slug> --remote` should show no stale claims.
   Emails accepted by the old Worker before step 5 have no outbox row; if their message was lost the
   reconciler re-publishes them after 10 minutes. Legacy `processing` emails become
   `delivery_unknown` after the grace period: **resolve them, do not assume they were sent or not.**
7. **Rollback:** `wrangler rollback --env production` (the old Worker ignores the new schema). Resolve
   any `delivery_unknown` emails first; the old dashboard does not know that status.

## Queue reliability: operating and recovery

```bash
pnpm queue:recovery inspect --project <slug> --remote          # read-only
pnpm queue:recovery resolve --project <slug> --email <email_id> --outcome failed --remote            # dry run
pnpm queue:recovery resolve --project <slug> --email <email_id> --outcome failed --remote --apply
```

`inspect` lists, per project: pending dispatch intents (attempts, due time, last error code),
exhausted intents, retrying emails (`send_attempts`, `next_attempt_at`), stale claims (with whether
they will be re-queued or marked unknown), `delivery_unknown` emails and recent failures, all with
`emailId` and `requestId` for log correlation, and **never** recipients, subjects, bodies, codes or
keys. Without `--remote` it targets the local database.

For a `delivery_unknown` email, decide from evidence outside Andersend (recipient inbox, the
`providerMessageId` in the `Processed email job` log line, Cloudflare Email Sending logs), then:

| Outcome                                     | When                                               | Effect                                          |
| ------------------------------------------- | -------------------------------------------------- | ----------------------------------------------- |
| `--outcome sent --provider-message-id <id>` | You confirmed Cloudflare accepted it               | `sent` (+ operator event)                       |
| `--outcome failed`                          | You confirmed it was **not** sent                  | `failed`, code `operator_confirmed_not_sent`    |
| `--outcome resend --accept-duplicate-risk`  | You accept that the recipient may receive it twice | back to `queued` via the outbox; counters reset |

`resolve` touches exactly one email of exactly one project, only while it is `delivery_unknown`;
without `--apply` it prints the SQL and changes nothing. `--remote` is required for production and
wrangler asks for confirmation. The CLI runs the guarded statements in one `wrangler d1 execute`;
unlike the Worker's D1 `batch()`, wrangler does not document that call as a single transaction,
so re-run `inspect` afterwards (the guards make a re-run safe).

Persistence failure after provider acceptance logs `persistence_failed` with `providerMessageId`
(an ID, not content): use it as evidence when resolving.

## Rollback

- Code: `wrangler rollback --env production` (previous Worker version), or redeploy the previous
  commit. Migration 0007 is additive and is not rolled back (the old Worker ignores it); see
  "Queue reliability: rollout".
- Stop all sending quickly: revoke the key
  (`pnpm api-key:revoke --project <slug> --name <name> --remote --apply`).
- Do **not** switch `EMAIL_PROVIDER` to `mock` in production: it is rejected by design (503).
- DNS: never delete/replace SPF/DKIM/DMARC to "roll back"; remove only records you added, one at a
  time.

## Security & sensitive data

### Permissions matrix

Every `/v1` route declares a scope; a key without it gets `403 forbidden` (typed envelope), an
unknown or missing key stays `401`. Scopes are stored per key (`api_keys.scopes`) and never taken
from the request.

| Endpoint                            | Scope             | `sender` | `reader` | `admin` |
| ----------------------------------- | ----------------- | :------: | :------: | :-----: |
| `POST /v1/emails`                   | `emails:send`     |   yes    |    -     |   yes   |
| `GET /v1/emails/:id/status`         | `emails:status`   |   yes    |   yes    |   yes   |
| `GET /v1/emails`, `/:id`, `/events` | `emails:read`     |    -     |   yes    |   yes   |
| `GET /v1/emails/:id/content`        | `emails:content`  |    -     |    -     |   yes   |
| `GET /v1/templates`                 | `templates:read`  |    -     |   yes    |   yes   |
| `POST/PUT/DELETE /v1/templates`     | `templates:write` |    -     |    -     |   yes   |
| `GET /v1/api-keys`                  | `api-keys:read`   |    -     |    -     |   yes   |
| `GET /v1/stats`                     | `stats:read`      |    -     |   yes    |   yes   |
| `/v1/dev/*` (non-production only)   | `dev:reset`       |    -     |    -     |    -    |

`sender` is the default for new keys. Sensitive messages' content is **never** returned by any
scope. Idempotent replay of `POST /v1/emails` works with `emails:send` alone.

### Key configuration for consumers

- Portfolio / FalcoTech contact form and Estética PM / ForgeCMS: **`sender`** keys.
- Owner/operator key (`falcotech` today): upgrade explicitly, never implicitly.

```bash
pnpm api-key:create --name portfolio --preset sender --remote   # prints the key once
pnpm api-key:scopes list --remote                                # scopes per key
pnpm api-key:scopes set --name falcotech --preset admin --remote # dry run
pnpm api-key:scopes set --name falcotech --preset admin --remote --apply
```

### Sensitive messages (auth codes, recovery links)

```ts
await client.send({
  to: "user@example.com",
  from: "auth@andersseen.dev",
  subject: "Your sign-in code",
  html: `<p>Your code is <b>${code}</b></p>`,
  sensitive: true, // default expiry 900 s
  expiresInSeconds: 600, // optional; sensitive max 86400, others 30–604800
});
```

Behavior: the subject is not searchable and is shown as "Sensitive message"; template variables are
not stored; the body is erased in the same transaction that settles the email (`sent`, `failed`,
`delivery_unknown`, `expired`, retries exhausted), leaving status, timestamps and event metadata.
The deadline is checked at claim, immediately before the provider call, before retry scheduling,
during dispatcher recovery/reconciliation and in operator resend. An expired message is never sent:
`failed` + `message_expired` (a never-started claim) or it stays `delivery_unknown` if a provider
call may already have started. A sensitive or purged message can not be resent by `queue:recovery`.
There is no auto-detection of sensitive content.

### Retention

| Variable                   | Default                | Meaning                                               |
| -------------------------- | ---------------------- | ----------------------------------------------------- |
| `RETENTION_MODE`           | `report` outside local | `enforce` deletes; anything else only reports         |
| `RETENTION_CONTENT_DAYS`   | `30`                   | settled email body/variables purged after N days      |
| `RETENTION_RECIPIENT_DAYS` | `90`                   | recipient columns cleared after N days (`0` disables) |

Runs in the existing 1-minute scheduled handler, bounded to 50 rows per category per run, using
partial indexes; records and lifecycle metadata are kept (full-record deletion is not automated).
Production ships `report`. Cloudflare D1 backups / Time Travel are not erased by this.
Preview without deleting: `pnpm queue:recovery retention --project <slug> --remote`.

### Rollout (owner-gated; nothing here has been executed)

1. Review the PR, merge.
2. Apply migration **before** deploying the Worker: `pnpm --filter @andersseen/api exec wrangler d1
migrations apply andersend-db --remote --env production` (0007 first if not yet applied).
   Existing keys become `sender`; the `falcotech` key then needs `api-key:scopes set ... --apply`
   if it must read/inspect.
3. Deploy (manual workflow or `pnpm deploy:api`); check `/health` shows `readiness`.
4. Run `pnpm email:smoke --allow-production-send` with a **sender** key (it only uses `/status`).
5. Watch retention report counts, then set `RETENTION_MODE=enforce` in `wrangler.jsonc` and deploy.

Rollback: redeploy the previous Worker version; migration 0008 columns are additive and ignored by
old code (old code would, however, not enforce scopes).

## Sending limits and consumer onboarding

Per-key request limit, per-key and per-project accepted-email allowances (migration 0009,
`SEND_LIMIT_*`, `pnpm api-key:limits`). Guarantees and limitations are in
[`consumer-onboarding.md`](consumer-onboarding.md#sending-limits-what-you-are-configuring);
the end-to-end checklist is [`first-consumer-rollout.md`](first-consumer-rollout.md).

### Rollout (owner-gated; nothing here has been executed)

1. Apply migration **0009** after 0007/0008 (additive): `pnpm db:migrate:remote`. An old Worker
   ignores it (and does not limit).
2. Review `SEND_LIMIT_*` in `env.production` (proposed 30/min, 20/h, 100/day, project 200/day) and
   deploy. The Cron pass also purges counter rows older than two days.
3. Verify with a deliberately low key (or locally): the Nth+1 send returns `429` with `Retry-After`.
4. Per-consumer overrides: `pnpm api-key:limits set ... --apply`.

Operating: a consumer reporting `429` is not an outage; read `error.details.limit`
(`requests_per_minute` vs `accepted_emails`) and `Retry-After`. `503 "Sending is temporarily
unavailable"` means the counter store failed (D1) and nothing was accepted. Rollback: redeploy the
previous Worker; never "turn the limiter off" in place, raise the numbers instead.

## Dashboard access

Activating the authenticated dashboard is a separate, owner-gated procedure that needs this API
deployed first: [dashboard access](dashboard-access.md).

## Known remaining risks

Queued/processing sensitive content is plaintext in D1 and the Worker until it settles (no
application-level encryption); D1 backups/Time Travel are not erased; sending limits are fixed-window and per key/project only (nothing limits unauthenticated traffic; use a WAF rule); a
`delivery_unknown` email has no provider identifier, so delivery events cannot resolve it and it needs a human; exactly-once
delivery is impossible with this provider; recovery depends on the Cron Trigger being deployed;
Cloudflare Queues without a DLQ drop a message after `max_retries` (recovered from state); the
legacy backlog is only purged once `RETENTION_MODE=enforce`; keys are managed by CLI only.
