## MODIFIED Requirements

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
