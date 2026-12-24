## ADDED Requirements

### Requirement: Send reports replays and current status

`client.send()` SHALL return the message `id`, its `status` and whether the request was a replay.

#### Scenario: Retry of a failed message

- **WHEN** a send reuses the idempotency key of a message that failed
- **THEN** the result is `status: "failed"` and `replayed: true`
