# Changelog

All notable changes to `@andersseen/andersend` are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the package follows
[Semantic Versioning](https://semver.org/) (see [Versioning](README.md#versioning)).

## [Unreleased]

## [0.1.1] - not published yet

No code changes. First release published from GitHub Actions with npm Trusted Publishing, so the
package carries provenance: npm shows the commit and the workflow that built it.

## [0.1.0] - 2026-12-31

First public package version. The SDK previously existed only inside the Andersend monorepo as the
private `@andersseen/sdk` (`0.0.0`); this is the same code, packaged for independent installation.

### Added

- Compiled ESM build (`dist/index.js`) with bundled TypeScript declarations (`dist/index.d.ts`).
  The shared contracts are inlined; `zod` is the only runtime dependency.
- `timeoutMs` client option (default 30 s) and a per-call `{ signal }` for `client.send()`.
- `AndersendConfigError`, thrown by `createAndersendClient()` for an unusable API key, `baseUrl`
  or `timeoutMs`.
- Public type exports for every resource input/output, plus `EmailStatus`, `SendResult`,
  `SendOptions` and the scope/status constants, so consumers never import the private contracts.
- `EmailSender` now carries the optional `from`, `replyTo`, `idempotencyKey`, `sensitive` and
  `expiresInSeconds` fields, so adapters can forward the security properties of auth messages.
- `client.send()` also returns `status` and `replayed`, so a retry can tell that the earlier message
  had already failed. `EmailSender` is unchanged and still satisfied.
- `DashboardStats.acceptedRate` (optional): emails the provider accepted, over those with a known
  result. Absent when the server predates it.
- `delivery` (optional) in `emails.getStatus()`, `emails.get()` and `emails.list()`: what each
  recipient's server did with the message, with the types `EmailDelivery`, `RecipientDelivery`,
  `DeliveryResult` and `DeliverySummary`. Absent when the server predates it.
- Templates made of blocks: `templates.create()` and `templates.update()` accept a `design` instead of
  `html` and `text`, which the API generates. `Template.design` (optional) returns it, with the types
  `TemplateDesign`, `DesignBlock`, `ContentBlock` and `DesignTheme`. It needs an API with migration 0011.
- `ApiKey.sendLimits` (optional) and the `ApiKeySendLimits` type: the effective per-key sending
  limits reported by `apiKeys.list()`. Absent when the server predates it.
- MIT license.

### Changed

- Package renamed from `@andersseen/sdk` to `@andersseen/andersend`.
- `baseUrl` is validated (absolute `https://`, or `http://` for localhost only) and normalized.
- Server error messages surfaced by the resource client are bounded, stripped of control
  characters and redacted of the API key.
- Network failures and malformed responses from the resource client are now
  `AndersendProviderError` (`network_error`, `bad_response`, `timeout`) instead of raw `fetch` or
  `ZodError` failures. They extend `AndersendApiError`, so existing `catch` blocks still match.
- A 409 from `client.send()` now has `code: "conflict"` and `fields: ["idempotencyKey"]`.
- `client.send()` applies the API's address rule: `from` and `replyTo` names may not contain commas,
  semicolons, quotes or backslashes. They used to pass locally and fail on the server.
- `emails.send()` rejects unknown fields instead of dropping them, like the API.
- `templates.create()` and `templates.update()` reject placeholders that cannot be filled, such as
  `{{first-name}}`, like the API.

### Fixed

- A missing `Retry-After` header on a 429 was reported as `retryAfterSeconds: 0`; it is now
  `undefined`. HTTP-date values are parsed.
- `templates.update()` without `variables` erased the stored example values.
- A detached global `fetch` could throw `Illegal invocation` on Cloudflare Workers.
