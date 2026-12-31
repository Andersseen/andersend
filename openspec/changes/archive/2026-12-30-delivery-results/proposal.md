## Why

An email stops at `sent`: Cloudflare accepted it. If the recipient's server returns it a second later,
Andersend still says `sent`, and nobody finds out.

Cloudflare publishes an event for each recipient. On 2026-12-30 a real email confirmed that the event
carries the same identifier that `send()` returned, which is the only safe way to match them.

## What Changes

- A second queue consumer stores one result per recipient (migration 0010).
- The API, the SDK and the dashboard show it in a new optional field, `delivery`. `status` keeps its
  meaning: whether Andersend could hand the message over.

## Decisions

- **Match by identifier only.** Matching by address and time could blame the wrong email. That is why
  `delivery_unknown` emails, which have no identifier, are not resolved.
- **Rules that ignore order.** Neither Cloudflare nor the queue promises it. The same rules make a
  repeated event harmless, so no list of past event ids is stored.
- **No addresses, subjects or server replies** in the table or the logs: place in the email and SMTP
  code are enough.
- **No webhooks and no blocked-address list.** Cloudflare already stops sending to addresses that
  bounce for good.

## Impact

- `packages/contracts`, `packages/database`, `apps/api`, `packages/sdk`, `apps/dashboard`.
- The sending queue, retries and idempotency do not change.
- The owner creates the queue, applies the migration, deploys and adds the subscription.
