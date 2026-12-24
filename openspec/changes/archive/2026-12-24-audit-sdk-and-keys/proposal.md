## Why

Retrying with the idempotency key of a failed message answers 202 with `status: "failed"`, but
`client.send()` returned only `{ id }`, so the consumer believed it had been accepted. Revoking a key
required hand-written SQL against production.

## What Changes

- `client.send()` returns `{ id, status, replayed }`. `EmailSender` is unchanged.
- `pnpm api-key:revoke`: dry run by default, exactly one active key, by name or prefix.

## Non-goals

Resending a failed message with the same key, and key management over HTTP.
