# Consumer onboarding

How an application becomes an Andersend consumer. Written for the owner (single developer), so each
step is a command or a decision, not a process. Nothing here has been run against production by
engineering; the production gates are in [`first-consumer-rollout.md`](first-consumer-rollout.md).

## Principles

1. **One project per application**, one **`sender`-preset key per project and environment**.
   `sender` = `emails:send` + `emails:status`: it can submit mail and ask for the _sanitized status_
   of a message it knows the id of. It cannot read bodies, recipients lists or other keys.
2. **Never share one key between applications** and never use an `admin` key (or the local dev key)
   from an application. A leaked key then costs one application's allowance, and revoking it breaks
   one application.
3. **The key lives only in the consumer's server-side secret store.** Never in the browser bundle,
   never in git, never in `wrangler.jsonc` `vars`.
4. **Sending allowances are explicit** (per key, plus a project aggregate). They are an abuse brake
   for _your_ consumers, not billing. See "Sending limits" below.
5. **`202` means accepted for processing**, not "in an inbox". Consumer copy and logs must say so.

## Workflow (any application)

All commands are the existing owner tooling; add `--remote` only when you are authorised to touch
production (the `falcotech`-era key and the production database already exist).

```bash
# 1. Project + least-privilege key (the project is created if missing). Prints the key ONCE.
pnpm api-key:create --name portfolio-prod --project-slug portfolio --project-name "Portfolio" --preset sender --remote

# 2. Optional per-key allowance (dry run unless --apply). Defaults come from SEND_LIMIT_*.
pnpm api-key:limits set --project portfolio --name portfolio-prod --emails-per-hour 10 --emails-per-day 40 --remote
pnpm api-key:limits set --project portfolio --name portfolio-prod --emails-per-hour 10 --emails-per-day 40 --remote --apply

# 3. Confirm what the key can do and its overrides.
pnpm api-key:scopes list --project portfolio --remote
pnpm api-key:limits list --project portfolio --remote
```

Then, in the consumer (names are conventions, see the per-application sections):

| Variable            | Where              | Meaning                                                            |
| ------------------- | ------------------ | ------------------------------------------------------------------ |
| `ANDERSEND_API_URL` | plain var          | `https://api.mail.andersseen.dev` (local: `http://localhost:8787`) |
| `ANDERSEND_API_KEY` | **secret**         | the sender key from step 1                                         |
| `*_FROM`            | plain var          | sender address; must be allowed by the API's `ALLOWED_SENDERS`     |
| destination address | server-side config | never taken from visitor input                                     |

Cloudflare Worker secret (consumer repo): `wrangler secret put ANDERSEND_API_KEY` (and for a
Workers Builds / Pages project, the dashboard's _encrypted_ variable). Authorised sender addresses
are an **API-side** setting: add the consumer's `from` (or `@domain`) to `ALLOWED_SENDERS` in
`apps/api/wrangler.jsonc` `env.production` and redeploy; being listed there does not mean
Cloudflare has verified the domain.

### Sending limits (what you are configuring)

| Limit                               | Scope   | Window | Default | Counts                                                                      |
| ----------------------------------- | ------- | ------ | ------- | --------------------------------------------------------------------------- |
| `SEND_LIMIT_REQUESTS_PER_MINUTE`    | key     | minute | 30      | every authenticated `POST /v1/emails`, including replays and invalid bodies |
| `SEND_LIMIT_EMAILS_PER_HOUR`        | key     | hour   | 20      | newly accepted logical emails                                               |
| `SEND_LIMIT_EMAILS_PER_DAY`         | key     | day    | 100     | newly accepted logical emails                                               |
| `SEND_LIMIT_PROJECT_EMAILS_PER_DAY` | project | day    | 200     | newly accepted logical emails, all keys                                     |

Guarantees: strict (D1-serialised, atomic with acceptance; parallel requests cannot exceed them);
replays of an accepted `Idempotency-Key` never consume the email allowance; windows are fixed and
UTC-aligned (up to 2× the limit can be used across a window boundary); excess → HTTP `429`,
`error.code = "rate_limited"`, `Retry-After` = seconds until the exhausted window ends; if the
counter store fails the request is refused with `503` (never "unlimited"). Not provided: limits for
unauthenticated traffic (use a Cloudflare WAF rate-limiting rule on the API hostname if you want
that), per-recipient limits, billing. Unset/invalid values fall back to the defaults above.

**Proposed allowances** (owner decision, not applied anywhere): portfolio 10/hour, 40/day; Estética PM
20/hour, 100/day; ForgeCMS auth 30/hour, 200/day (auth bursts are real). Keep the project aggregate
at or above the sum of what you actually expect.

### Rotation and revocation (owner tooling only)

There is no key lifecycle over HTTP yet. **Rotate**: mint a new key (`api-key:create --name
portfolio-prod-2 ...`), deploy it as the consumer's secret, confirm sends, then revoke the old one.
**Revoke** (dry run first; it cannot be undone):

```bash
pnpm api-key:revoke --project portfolio --name portfolio-prod --remote
pnpm api-key:revoke --project portfolio --name portfolio-prod --remote --apply
```

Revoked keys get 401 at the next request. If two active keys share a name, choose one with
`--prefix`. Keep names unique per project.

### Local development

`pnpm dev:api` starts the API on `:8787` with the **mock provider** (no real mail). Mint a local key
with `pnpm api-key:create --name portfolio-local` (no `--remote`), point `ANDERSEND_API_URL` at
`http://localhost:8787`. To send to the deterministic failure path use `fail@example.com`. Local
limits are loose on purpose; lower them with `.dev.vars`/`--var SEND_LIMIT_...` to exercise 429.
`pnpm --filter @andersseen/api test:integration` runs a packed-SDK consumer against a throwaway local
API and is the reference for how a consumer should behave.

### Production verification (per consumer)

1. `curl https://api.mail.andersseen.dev/health` shows `readiness` (the Worker is new enough).
2. `pnpm email:smoke --to <your inbox> --api-url https://api.mail.andersseen.dev --allow-production-send`
   with the **consumer's own** key: a REAL email. Needs owner authorisation.
3. Confirm the message in the inbox (not just `202`/`sent`), including `Reply-To` and the sender.
4. Check `status` (`GET /v1/emails/:id/status` or `client.emails.getStatus`) reaches `sent`.

### Troubleshooting

| Symptom                                    | Likely cause / action                                                                                           |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------- |
| `401`                                      | wrong/revoked key, key from another environment; the dev key is refused in production                           |
| `403` "lacks the required permission"      | key is not `sender`+; `api-key:scopes list`                                                                     |
| `403` "sender address is not permitted"    | `from` not in `ALLOWED_SENDERS`                                                                                 |
| `422`                                      | invalid body; `error.details` names fields, never values                                                        |
| `409`                                      | same `Idempotency-Key` with a different payload (consumer bug: key must be derived from the content/submission) |
| `429` + `Retry-After`                      | allowance or burst exceeded; wait, or raise it deliberately with `api-key:limits`                               |
| `503` "Sending is temporarily unavailable" | limiter/D1 outage or invalid provider config (`/health` readiness)                                              |
| `503` "Email sending is not available"     | provider configuration invalid (`/health` readiness lists issue codes)                                          |
| accepted but never `sent`                  | Cron/queue not deployed, `delivery_unknown`; `pnpm queue:recovery inspect`                                      |
| `sent` but not in the inbox                | production delivery is **not verified** yet (Email Sending activation, SPF/DKIM/DMARC, spam folder)             |

## A. Personal portfolio (first consumer)

Project `portfolio`, key `portfolio-prod` (+ `portfolio-local`). Public contact form → server route
→ SDK → Andersend. Repository `Andersseen/new-portfolio`; the concrete migration, rollback and
release gates are in [`consumer-integration-portfolio.md`](consumer-integration-portfolio.md).
Allowance: low (10/h, 40/day) because the form is public; the form's own protection comes first.

## B. Estética PM

Project `estetica-pm`, its own sender key and, if it has its own domain, its own sender address(es)
in `ALLOWED_SENDERS`. Same pattern as the portfolio (server-side SDK, stable per-submission
idempotency key, destination under server control). No production change to Estética PM is part of
this increment; do not reuse the portfolio's key.

## C. ForgeCMS authentication notifications

Project `forgecms-auth` (or one per ForgeCMS site), sender key, **separate** from marketing/contact
mail so a contact-form flood cannot starve login codes (allowances are per key and per project).

ForgeCMS core must stay **provider-independent**: it defines its own `EmailSender` port and ships no
Andersend dependency. The Andersend-specific adapter lives in the host application (or an optional
adapter package). The SDK's structural `EmailSender` (copy the 12-line interface, do not import the
package into core) is what the fixture `packages/sdk/consumer-tests/fixtures/forgecms-adapter`
demonstrates. Contract for each message kind:

| Message             | `sensitive` | `expiresInSeconds`             | Idempotency key            | Notes                                                                                |
| ------------------- | ----------- | ------------------------------ | -------------------------- | ------------------------------------------------------------------------------------ |
| One-time login code | `true`      | the code's real TTL (e.g. 600) | `login-code:<challengeId>` | one key per _challenge_; a resend creates a new challenge/key                        |
| Email verification  | `true`      | the token's TTL                | `verify-email:<tokenId>`   | link token = secret                                                                  |
| Password recovery   | `true`      | the token's TTL (short)        | `password-reset:<tokenId>` | never include the old password; do not reveal account existence in the HTTP response |
| Non-secret notice   | `false`     | optional                       | `<kind>:<eventId>`         | e.g. "your password was changed"                                                     |

Rules: `expiresInSeconds` must equal (never exceed) the real token lifetime, so Andersend never
delivers a code that is already dead; a sensitive message is erased once delivery settles and a
`delivery_unknown` sensitive message is **not** resendable, so the application's answer to an
ambiguous outcome is "request a new code" (new challenge, new key), never "retry the old key
forever". Treat `429` as "slow down" and show a generic message. The adapter must not retry
automatically after a timeout without the **same** key. API authentication is the least-privilege
sender key; nothing else about Andersend leaks into ForgeCMS core. This is a contract only; no
ForgeCMS code is changed by this increment.
