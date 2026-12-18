# Production runbook — first verified email delivery

Scope: `apps/api` on Cloudflare (`andersend-api-production`, `https://api.mail.andersseen.dev`)
sending through Cloudflare Email Service. Nothing here is automated; every mutating step needs the
owner. Last reviewed: 2026-12-18.

## Evidence legend

| Tag              | Meaning                                                                       |
| ---------------- | ----------------------------------------------------------------------------- |
| **[repo]**       | Configured in this repository (readable in git).                              |
| **[observed]**   | Seen remotely and non-mutatingly (public HTTP/DNS), dated. Not authoritative. |
| **[historical]** | Reported in STATE.md / past PRs; not re-verified.                             |
| **[owner]**      | Needs the owner's authenticated action in Cloudflare.                         |

## Current status (2026-12-18)

- Worker, D1 id, queue, custom domain, `send_email` binding `EMAIL`, sender vars: **[repo]**
  (`apps/api/wrangler.jsonc`, `env.production`; `wrangler deploy --env production --dry-run` passes).
- `https://api.mail.andersseen.dev/health` returns `ok`, `provider: cloudflare`, `database:
connected`: **[observed]**. It has no `readiness` block, so the deployed Worker predates this
  change and has not been redeployed.
- Public DNS shows `cf-bounce.andersseen.dev` with an SPF TXT (`include:_spf.mx.cloudflare.net`)
  and Cloudflare MX records, and `_dmarc.andersseen.dev` = `v=DMARC1; p=none;`: **[observed]**.
  This is consistent with onboarding having started; it does **not** prove the domain is
  _active_ for sending nor that DKIM is published (the DKIM selector is not discoverable from
  outside).
- D1 migrations 0001–0006, queue `andersend-emails`, key `falcotech`: **[historical]**.
- Email Sending enabled, domain verified, a real send, inbox receipt: **not verified**.
  No Cloudflare credentials were available to the engineering session
  (`wrangler whoami`: not authenticated), so no authenticated check was made.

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
   STATE.md and archive `api-production-deployment`.

## Status meanings

`queued` accepted by Andersend · `processing` consumer working · `sent` accepted by Cloudflare
(`messageId` stored) · `delivered` independently confirmed (no webhook exists yet; only the mock
provider sets it) · `failed` established failure. Acceptance is never inbox delivery.

## Failure diagnosis

| Symptom                                                                                                 | Likely cause / action                                                                                                                              |
| ------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/health` 503, `readiness.issues` non-empty                                                             | Fix the named config: `email_binding_missing`, `mock_provider_in_production`, `sender_policy_missing_in_production`, `default_from_not_allowed`, … |
| `POST /v1/emails` 503 `provider_unavailable`                                                            | Same as above (server logs carry `issues`).                                                                                                        |
| `POST /v1/emails` 403                                                                                   | `from` not in `ALLOWED_SENDERS`.                                                                                                                   |
| Email `failed`, `provider_misconfigured`                                                                | Config was invalid when the consumer ran; fix and send a **new** email (failed jobs are not replayed).                                             |
| Email `failed`, `e_sender_domain_not_available` / `e_email_sending_not_ready` / `e_sender_not_verified` | Domain not onboarded/active, or binding sender allow-list mismatch (step 1/3).                                                                     |
| Email `failed`, `e_recipient_plan_restricted` / `e_recipient_not_allowed`                               | Free plan or binding recipient restriction (step 2).                                                                                               |
| Email `failed`, `e_rate_limit_exceeded`, `e_daily_limit_exceeded`, `e_internal_server_error`            | Transient/quota; currently not auto-retried — send a new email later.                                                                              |
| Stuck `queued`/`processing`                                                                             | Consumer not running or crashed mid-job; check `wrangler tail --env production`. No automatic recovery yet (deferred).                             |
| `sent` but nothing in inbox                                                                             | Check spam, suppression list, DMARC/DKIM alignment, recipient server. Andersend cannot see further.                                                |

Correlate in logs (`wrangler tail --env production --format json`): `requestId` (also returned in
error bodies) → `emailId` → "Processed email job" line with `outcome`, `errorCode`, `durationMs`.
Logs contain IDs and sanitized codes only — no recipients, subjects or bodies.

## Rollback

- Code: `wrangler rollback --env production` (previous Worker version), or redeploy the previous
  commit. No schema change in this increment, so no DB rollback is needed.
- Stop all sending quickly: revoke the key
  (`wrangler d1 execute andersend-db --env production --remote --command "UPDATE api_keys SET revoked_at = datetime('now') WHERE name = '<name>'"`).
- Do **not** switch `EMAIL_PROVIDER` to `mock` in production: it is rejected by design (503).
- DNS: never delete/replace SPF/DKIM/DMARC to "roll back"; remove only records you added, one at a
  time.

## Known remaining risks (next security increment)

Full email bodies (including verification codes) are stored in D1 and readable via
`GET /v1/emails/:id` with any key of the same project; no retention policy; no per-key scopes; no
rate limiting; no queue recovery or outbox; no delivery/bounce webhooks (`sent` is the ceiling);
transient Cloudflare errors are final failures.
