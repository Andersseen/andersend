## Why

A sign-in code that met the spent daily quota was stored as `message_expired` although it still had
minutes left. Whoever investigated looked at the deadline instead of the quota.

## What Changes

- When the quota is spent and the deadline does not allow the hourly wait, the email fails with
  `e_daily_limit_exceeded`. When it stops, and the content being erased, do not change.
- The dashboard's timeline says that the quota was spent and that there was no time for another try.

## Impact

- `packages/email-core`, `apps/dashboard`. No change to the queue, retries, idempotency or schema.
