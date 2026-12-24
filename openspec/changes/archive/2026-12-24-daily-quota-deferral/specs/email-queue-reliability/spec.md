## ADDED Requirements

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
- **THEN** the email is `failed` with `message_expired` and is never sent

#### Scenario: Operator resend

- **WHEN** an operator resends a message that had waited before
- **THEN** a new 48-hour window starts

## MODIFIED Requirements

### Requirement: Provider outcome integrity

Provider errors SHALL be classified `permanent`, `configuration`, `retryable`, `quota` or `unknown`.
Only `retryable` (bounded attempts, backoff, durable) and `quota` (see "Daily quota deferral") SHALL
be retried automatically. `unknown` SHALL yield `delivery_unknown`. A failure to persist an outcome
SHALL NOT be recorded as a provider failure.

#### Scenario: Persistence fails after acceptance

- **WHEN** the provider accepts and the outcome write fails
- **THEN** the email is never marked `failed`, the provider is not called again, and recovery yields
  `delivery_unknown`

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
