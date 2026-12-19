## ADDED Requirements

### Requirement: Per-key request limit

`POST /v1/emails` SHALL be limited per API key per minute, applied after authentication and
authorization and before request validation. Excess requests SHALL receive HTTP 429 with code
`rate_limited`, the standard error envelope and a `Retry-After` header (whole seconds until the
window ends). A rejected request SHALL NOT increase the counter.

#### Scenario: Limit exceeded

- **WHEN** a key with a limit of 3 sends 5 requests inside one minute
- **THEN** requests 4 and 5 receive 429 with `Retry-After` between 1 and 60

#### Scenario: Authentication first

- **WHEN** the key is invalid or lacks `emails:send`
- **THEN** the answer is 401/403 and no counter is created or changed

### Requirement: Strict accepted-email allowance

New logical emails SHALL be limited per key (per hour and per day) and per project (per day). The
allowance SHALL be consumed in the same D1 transaction that accepts the email, so concurrent
requests cannot exceed it and a refused request leaves no email, event, outbox row or counter change.

#### Scenario: Parallel requests

- **WHEN** 12 parallel requests with distinct idempotency keys hit a key with an hourly allowance of 3
- **THEN** exactly 3 are accepted (202) and 9 receive 429, and exactly 3 emails and 3 outbox rows exist

#### Scenario: Isolation

- **WHEN** one key or one project exhausts its allowance
- **THEN** other keys and other projects are unaffected (a project aggregate applies to all keys of that project only)

### Requirement: Idempotency preserved

An equivalent retry of an accepted email SHALL return the original id without consuming the email
allowance, even when it is exhausted; a conflicting payload SHALL still receive 409. Replays SHALL
still count against the request limit.

#### Scenario: Replay after exhaustion

- **WHEN** the allowance is exhausted and the original request is retried with the same key
- **THEN** 202 with the original id and `Idempotent-Replayed: true`

### Requirement: Fail closed and bounded

If the counter store is unavailable the request SHALL be refused (503) with nothing accepted. Counter
rows SHALL contain only internal identifiers, SHALL NOT contain raw keys, hashes, addresses or
content, and rows of windows that ended more than two days ago SHALL be deleted by the scheduled
pass in bounded batches. Missing or malformed configuration SHALL fall back to finite defaults.

#### Scenario: Storage outage

- **WHEN** the counter write fails
- **THEN** 503 `provider_unavailable`, no email persisted, no exception text in the response

### Requirement: SDK behaviour

The SDK SHALL map the 429 response to `AndersendRateLimitError` (with `retryAfterSeconds`,
`retryable: true`) and SHALL NOT retry automatically.

#### Scenario: One call, one request

- **WHEN** `client.send()` receives 429
- **THEN** it throws once and issues exactly one HTTP request
