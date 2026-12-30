## Context

Audit of HTTP → auth → validation → D1 → Queue → consumer → `processEmailJob` → provider →
status/events found: silent mock fallback (`createEmailProvider`), `successStatusFor` and `/health`
duplicating provider logic with a different fallback, no sender restriction, raw provider messages
persisted into `emails.error_message` and `email_events`, a loose address regex that admitted CR/LF,
and no job-to-request correlation. `send()` resolving only means Cloudflare accepted the message.

## Decisions

- **One pure `resolveEmailConfig(env)`** consumed by `/health`, the producer route, the queue and
  the factory, so they cannot disagree. Issue codes are stable strings, safe to expose.
- **No fallback, anywhere.** Invalid config → factory throws; producer returns 503 before writing;
  consumer fails jobs with `provider_misconfigured` (visible, queryable) rather than `retry()`
  (which would silently drop after `max_retries`) or ack-and-lose.
- **Unknown `ENVIRONMENT` ⇒ production** (also tightens dev-key auth against typos like `prod`).
- **Sender policy lives in `email-core`, parsing in `contracts`.** `ALLOWED_SENDERS` entries are
  addresses or `@domain`; empty means unrestricted outside production and invalid in production.
  Policy is evaluated on the parsed mailbox, so a display name cannot smuggle an allowed address.
  Allowed ≠ verified by Cloudflare; the runbook states this. Optionally also set the binding's
  `allowed_sender_addresses` for defence in depth (not done: it would duplicate the list).
- **Health stays additive.** `readiness` is optional; `provider` gains `invalid`;
  `deliveryVerification` is a literal `not_verified`. Dashboard labels updated.
- **Success semantics unchanged:** real provider → `sent`, mock → `delivered`; `delivered` is never
  derived from Cloudflare acceptance.
- **Provider error sanitisation:** only `E_*` codes matching a pattern are persisted (lower-cased),
  with fixed messages from the documented error list; everything else becomes
  `cloudflare_send_failed`. Unknown exceptions in `processEmailJob` persist a fixed message.
- **Smoke test is a script, not an endpoint.** Pure core with injected `fetch`/clock for mocked
  tests; at most one POST per run; ambiguous outcomes are reported, never retried; key only from
  env; non-local targets require `--allow-production-send`.

## Risks / deferred

Full bodies and verification codes remain stored in D1 and readable by any project key (next
security increment). No delivery webhooks, so `sent` is the ceiling in production. Error-code
retryability is not documented by Cloudflare; transient codes are currently final failures (no
automatic retry), which is acceptable for a first send but should be revisited with queue recovery.
