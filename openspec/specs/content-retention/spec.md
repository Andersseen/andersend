# content-retention Specification

## Purpose

Stored message content and recipient data have bounded lifetimes enforced automatically, without
weakening delivery reliability or idempotency.

## Requirements

### Requirement: Configurable bounded retention

The scheduled maintenance pass SHALL erase the content (subject, bodies, template variables) of
settled regular messages after `RETENTION_CONTENT_DAYS` (default 30) and the recipient addresses
after `RETENTION_RECIPIENT_DAYS` (default 90, 0 disables, never shorter than the content window and
only once content is erased) when `RETENTION_MODE` is `enforce`. Any other mode value SHALL behave as
`report`, which counts eligible rows without modifying data. Each pass SHALL be bounded per category.

#### Scenario: Window respected

- **WHEN** a pass runs with messages settled 29 and 31 days ago
- **THEN** only the older message's content is erased and its metadata remains

#### Scenario: Report mode

- **WHEN** the mode is `report`
- **THEN** nothing is modified and sanitized counts are logged

### Requirement: Content still needed for delivery is never purged

Retention SHALL NOT modify messages that are `queued` or `processing`, SHALL NOT alter processing
ownership (token, lease) and SHALL erase only after a state-guarded check inside the same
transaction.

#### Scenario: Old but in flight

- **WHEN** a `queued` or `processing` message is far older than the retention window
- **THEN** its content and ownership are unchanged

### Requirement: Idempotent, concurrency-safe cleanup

Cleanup SHALL be repeatable and safe under overlapping runs: each erased message gets exactly one
`content_purged` event, a second run changes nothing, and queries SHALL be served by partial indexes
with a bounded `LIMIT`.

#### Scenario: Overlapping runs

- **WHEN** several cleanup runs execute concurrently over the same eligible rows
- **THEN** every row is erased once and has exactly one `content_purged` event

### Requirement: Idempotency survives erasure

Erasing content SHALL keep the idempotency key and request fingerprint. A replay of an erased
message SHALL return the original id without recreating content or enqueuing a second email, and a
conflicting payload SHALL still return 409. Adding optional message-policy fields SHALL NOT change the
canonical form of requests that do not set them.

#### Scenario: Replay after purge

- **WHEN** a request is replayed after its message's content was erased
- **THEN** the original id is returned with `Idempotent-Replayed: true` and no row or outbox entry is added

### Requirement: Erased content cannot be recovered

After erasure the message SHALL NOT be reconstructable, claimable or resendable by recovery tooling,
and no copy SHALL remain in outbox rows, events or other tables.

#### Scenario: Recovery of an erased message

- **WHEN** an operator resends an erased `delivery_unknown` message
- **THEN** it stays `delivery_unknown` and the provider is never called

### Requirement: Operator dry run

`pnpm queue:recovery retention` SHALL print counts of what the policy would erase, read-only, and
SHALL never mutate data.

#### Scenario: Dry run output

- **WHEN** the dry run executes
- **THEN** it prints counts per category and no message content
