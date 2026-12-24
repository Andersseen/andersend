# sdk-send Specification

## Purpose

A minimal, Workers-compatible way to send one transactional email with the SDK.

## Requirements

### Requirement: Send one email

`client.send()` SHALL accept `{ to: string, subject, text, html?, from?, replyTo? }`, require a
non-blank plain-text body, and resolve to `{ id }` when the API accepts the message.

#### Scenario: Text-only message

- **WHEN** `send` is called without `html`
- **THEN** one `POST /v1/emails` with a single recipient is made and `{ id }` is returned

### Requirement: Structural sender type

The package SHALL export `EmailSender`, and `AndersendClient` SHALL be assignable to it.

#### Scenario: Consumer depends on the structural type

- **WHEN** a consumer types a dependency as `EmailSender`
- **THEN** an `AndersendClient` can be passed without a cast

### Requirement: Typed, non-leaking errors

`send` SHALL throw `AndersendInvalidInputError`, `AndersendAuthError`, `AndersendRateLimitError` or
`AndersendProviderError` (all `AndersendApiError`s). Error messages and serialized errors SHALL NOT
contain the API key, recipient, subject or body, and the SDK SHALL NOT log.

#### Scenario: Invalid input is rejected locally

- **WHEN** `to` is a list, or `subject` contains a line break
- **THEN** `AndersendInvalidInputError` is thrown and no request is made

### Requirement: Workers compatibility

The SDK runtime SHALL use only `fetch`/`Headers` and import no Node built-ins.

#### Scenario: Worker runtime

- **WHEN** the SDK runs in a Cloudflare Worker
- **THEN** `send` works using only `fetch`

### Requirement: Send reports replays and current status

`client.send()` SHALL return the message `id`, its `status` and whether the request was a replay.

#### Scenario: Retry of a failed message

- **WHEN** a send reuses the idempotency key of a message that failed
- **THEN** the result is `status: "failed"` and `replayed: true`
