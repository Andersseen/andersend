## Why

ForgeCMS will send one-time login codes through Andersend from a Cloudflare Worker. The SDK only
exposes `emails.send()` (array recipients, template-or-body input, `{ id, status }` result, one
untyped error class). A small, stable "send one transactional email" call with typed errors is
needed, without breaking the existing SDK surface.

## What Changes

- `client.send({ to, subject, text, html?, from?, replyTo?, idempotencyKey? })` → `{ id }`
  (additive; `emails.send()` is unchanged).
- Exported structural `EmailSender` type, satisfied by `AndersendClient`.
- Typed errors extending `AndersendApiError`: invalid input, auth/config, rate limit, provider.
- Optional `defaultFrom` client option.
- README: Cloudflare Worker example, error table, SPF/DKIM/DMARC guidance, validation scope.

Non-goals: server-side rate limiting, publishing the package, hiding bodies at rest in D1.

## Capabilities

### New Capabilities

- `sdk-send`: the single-message send API of `@andersseen/sdk`.

### Modified Capabilities

None.

## Impact

`packages/sdk` only (new `send.ts`, additions to `errors.ts`, `client.ts`, `http-client.ts`,
`index.ts`) and `README.md`. No API, contract or database change.
