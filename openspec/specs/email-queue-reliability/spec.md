# email-queue-reliability Specification

## Purpose

Accepted emails are durably recorded, dispatched at-least-once, processed with at most one provider
call per ownership claim, and recoverable after interruption, without ever claiming exactly-once
delivery or mislabelling an uncertain outcome.

## Requirements

### Requirement: Durable acceptance

`POST /v1/emails` SHALL persist the email, its `queued` event and a publish intent in one database
transaction before responding `202`. `202` SHALL mean durable acceptance only.

#### Scenario: Acceptance is atomic

- **WHEN** any of the three writes fails
- **THEN** none of them is persisted and the request fails

#### Scenario: Queue publication fails after acceptance

- **WHEN** the queue send throws
- **THEN** the response is still `202`, the intent stays pending with its attempt count and sanitised
  error code, and a later dispatcher run publishes it

#### Scenario: Dispatch is bounded and observable

- **WHEN** publication keeps failing
- **THEN** each run handles at most 25 intents, retries back off exponentially, and after 8 failed
  attempts the intent is `exhausted` and the email `failed` with `dispatch_exhausted`

### Requirement: HTTP idempotency

For the same project and `Idempotency-Key`, an equivalent request SHALL return the original email id
without a new logical send, concurrently or sequentially; a different logical request SHALL return
`409 conflict` without echoing message content. Different projects SHALL be independent. Requests
without a key SHALL behave as before. A key SHALL be 1–255 visible ASCII characters without spaces;
anything else SHALL be rejected with `422` before persisting anything.

#### Scenario: Concurrent equivalent requests

- **WHEN** N requests with one key and equal payloads run concurrently
- **THEN** all return `202` with the same id and exactly one email, event and intent exist

#### Scenario: Conflicting payload

- **WHEN** a request reuses a key with a different payload
- **THEN** the response is `409` with the standard error envelope and no message content

#### Scenario: Template replay

- **WHEN** a template send is replayed after the template changed
- **THEN** the original id is returned and nothing is re-rendered; changed `variables` conflict

#### Scenario: Pre-migration record

- **WHEN** a key matches a row without a fingerprint
- **THEN** the original id is returned and no second email is created

### Requirement: Atomic processing claims

Processing SHALL begin with an atomic, project-scoped claim carrying an ownership token and lease.
Only the holder SHALL record outcomes; writes by a stale holder SHALL change nothing. Status changes
and their lifecycle events SHALL commit together or not at all.

#### Scenario: Duplicate or concurrent delivery

- **WHEN** the same job is delivered N times concurrently or after completion
- **THEN** the provider is called exactly once and lifecycle events are not duplicated

#### Scenario: Stale owner

- **WHEN** a worker whose claim was reconciled tries to start a send or record an outcome
- **THEN** it does not call the provider and its writes are rejected

### Requirement: Safe recovery of interrupted processing

An expired claim that never started a send SHALL be re-queued (bounded). An expired claim that started
a send, or a legacy `processing` row, SHALL become `delivery_unknown` and SHALL NOT be re-queued
automatically. `queued` emails with no live publication SHALL be re-published (bounded).

#### Scenario: Crash before sending

- **WHEN** a consumer dies after claiming and the lease expires
- **THEN** the email returns to `queued` and is sent once

#### Scenario: Crash during the provider call

- **WHEN** a consumer dies after the send-started marker
- **THEN** the email becomes `delivery_unknown` and the provider is never called again

### Requirement: Provider outcome integrity

Provider errors SHALL be classified `permanent`, `configuration`, `retryable`, `quota` or `unknown`.
Only `retryable` (bounded attempts, backoff, durable) and `quota` (see "Daily quota deferral") SHALL
be retried automatically. `unknown` SHALL yield `delivery_unknown`. A failure to persist an outcome
SHALL NOT be recorded as a provider failure.

#### Scenario: Persistence fails after acceptance

- **WHEN** the provider accepts and the outcome write fails
- **THEN** the email is never marked `failed`, the provider is not called again, and recovery yields
  `delivery_unknown`

### Requirement: Daily quota deferral

When the provider rejects a message because the account's daily quota is spent, the email SHALL
return to `queued` and be tried again one hour later, for at most 48 hours after the first such
rejection and never past the message deadline. Waiting SHALL NOT spend the claim budget, the send
attempts or the redispatch budget. Each wait SHALL be recorded as a `retry_scheduled` event with the
code and the time of the next try.

#### Scenario: The quota resets

- **WHEN** a message has waited many hours and the provider accepts the next try
- **THEN** it is sent exactly once and its ordinary retries were still available

#### Scenario: The quota never resets

- **WHEN** the next try would run more than 48 hours after the first quota rejection
- **THEN** the email is `failed` with `e_daily_limit_exceeded`

#### Scenario: The message expires first

- **WHEN** the next try would run at or after the message deadline
- **THEN** the email is `failed` with `e_daily_limit_exceeded`, because the quota and not the deadline
  stopped it, and is never sent; the dashboard's timeline explains it

#### Scenario: Operator resend

- **WHEN** an operator resends a message that had waited before
- **THEN** a new 48-hour window starts

### Requirement: Operator recovery

Diagnostics SHALL expose only identifiers, statuses, counters, timestamps and sanitised codes.
Resolution of `delivery_unknown` emails SHALL be explicit, project-scoped, bounded to one email per
invocation, atomic with an event, and available only through repository-owned tooling.

#### Scenario: No content in diagnostics

- **WHEN** the report is generated for an email with a recipient, subject and code
- **THEN** none of those values, nor any credential, appears in the output

#### Scenario: No public admin surface

- **WHEN** retry/replay/resolve routes are requested over HTTP
- **THEN** none exists

### Requirement: Email status lifecycle

The lifecycle SHALL be `queued → processing → sent|delivered|failed|delivery_unknown`; `processing →
queued` is allowed only for a bounded retry, a wait for the daily quota or a claim released before any send; `delivery_unknown`
is left only through explicit operator resolution. `sent` remains provider acceptance; `delivered`
remains confirmed delivery (or deterministic mock behaviour).

#### Scenario: Uncertain outcome is not a failure

- **WHEN** the provider outcome cannot be confirmed
- **THEN** the status is `delivery_unknown`, not `failed` and not `sent`

#### Scenario: Terminal statuses are final

- **WHEN** an email is `sent`, `delivered` or `failed`
- **THEN** no automatic process changes its status
