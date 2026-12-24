## Why

When Cloudflare's daily sending quota is spent, every message fails at once and for good, although the
quota resets by itself. The owner chose to wait instead (2026-12-24): try every hour, for up to 48
hours, and never after the message expires.

## What Changes

- `E_DAILY_LIMIT_EXCEEDED` moves from `configuration` to a new provider error class, `quota`.
- A `quota` rejection returns the email to `queued` for one hour through the existing outbox, with
  the reason `quota`. The claim and the send attempt are given back, and these waits do not count as
  lost queue messages, so none of the existing budgets changes.
- The start of the 48 hours is read from the first `quota` intent. No migration is needed.
- The dashboard timeline says why the email waits and when it is tried again.

## Impact

- `packages/email-core`, `packages/database`, `apps/api`, `apps/dashboard`. No contract change: the
  event is the existing `retry_scheduled`.
- Content of a waiting message stays stored for up to two days longer. Sensitive messages always
  expire within 24 hours, and the deadline wins.
- Residual risk, as with the rate limit: Cloudflare does not promise that a rejected message was not
  accepted.
