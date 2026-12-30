# email-production-readiness Specification

## Purpose

Production sending is explicit, fail-closed, observable and verifiable; accepted-by-provider is
never confused with delivered.

## Requirements

### Requirement: Fail-closed provider configuration

The API SHALL accept only `EMAIL_PROVIDER` values `mock` and `cloudflare`, SHALL reject `mock` in
production, SHALL require the `EMAIL` binding for `cloudflare`, and SHALL treat an unrecognised
`ENVIRONMENT` as production. It SHALL NOT fall back to the mock provider.

#### Scenario: Unknown provider

- **WHEN** `EMAIL_PROVIDER` is `resend` (or empty)
- **THEN** provider creation throws, `/health` returns 503 with `provider: "invalid"` and
  `POST /v1/emails` returns 503 `provider_unavailable` without persisting or queueing

#### Scenario: Invalid configuration reaches the consumer

- **WHEN** a queued job is processed under invalid configuration
- **THEN** the email is marked `failed` with code `provider_misconfigured` and nothing is sent

### Requirement: Sender policy

In production the API SHALL require a non-empty `ALLOWED_SENDERS` containing the default sender
and SHALL reject any other `from` with 403 before queueing. Addresses SHALL be parsed strictly
(display name supported; control characters, multiple addresses and malformed forms rejected).

#### Scenario: Unauthorised sender

- **WHEN** `from` is not an allowed address or domain
- **THEN** the response is 403 and no email row is created

### Requirement: Honest readiness diagnostics

`/health` SHALL report configuration readiness (`readiness`) and SHALL always report
`deliveryVerification: "not_verified"`. The response SHALL NOT include binding internals,
credentials or the allow-list.

#### Scenario: Healthy configuration

- **WHEN** `/health` returns 200
- **THEN** `readiness.deliveryVerification` is `not_verified` and no secret or allow-list is present

### Requirement: Status semantics

Provider acceptance SHALL be recorded as `sent`; the status `delivered` SHALL only be set by the mock
provider. What the recipients' servers did is reported separately (see `delivery-results`).

#### Scenario: Cloudflare accepts a send

- **WHEN** the binding returns a `messageId`
- **THEN** the email is `sent` with that `providerMessageId`, never `delivered`

### Requirement: Provider error mapping

The Cloudflare adapter SHALL map documented `E_*` errors to fixed messages, SHALL NOT persist raw
exception messages, and SHALL fail when no `messageId` is returned.

#### Scenario: Suppressed recipient

- **WHEN** the binding throws `E_RECIPIENT_SUPPRESSED` with a message containing the address
- **THEN** the email fails with code `e_recipient_suppressed` and a fixed message without the address

### Requirement: Safe correlation logging

Queue and producer logs SHALL include `requestId`, `projectId`, `emailId`, outcome, sanitized
error code and duration, and SHALL NOT include recipients, subjects, bodies or API keys.

#### Scenario: Job processed

- **WHEN** the consumer finishes a job
- **THEN** one structured log line carries `requestId`, `emailId`, `outcome` and `durationMs` and no recipient or body

### Requirement: Smoke test

`pnpm email:smoke` SHALL check health, authenticate, submit exactly one message with a unique
idempotency key, poll within a bounded timeout, report events, never print secrets or bodies,
refuse non-local targets without `--allow-production-send`, and state that inbox receipt needs
independent confirmation.

#### Scenario: Ambiguous outcome

- **WHEN** submit fails by network error or polling times out
- **THEN** the command exits non-zero, sends nothing further and prints how to re-check safely
