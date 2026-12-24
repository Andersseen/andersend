# sensitive-message-protection Specification

## Purpose

Authentication-related and other confidential messages can be sent without their content being
readable, searchable, loggable or deliverable after it stops being valid.

## Requirements

### Requirement: Explicit sensitive-message contract

`POST /v1/emails` SHALL accept optional `sensitive` (boolean) and `expiresInSeconds` (integer,
30–604 800; sensitive messages at most 86 400). A sensitive message without `expiresInSeconds` SHALL
default to 900 seconds. Omitting both SHALL leave existing behaviour unchanged. The system SHALL NOT
attempt to detect sensitive content automatically.

#### Scenario: Backward compatible request

- **WHEN** a request omits both fields
- **THEN** it is accepted exactly as before and has no deadline

#### Scenario: Out-of-range lifetime

- **WHEN** a sensitive message asks for more than 86 400 seconds
- **THEN** the request is rejected with a validation error and nothing is stored

### Requirement: Sensitive content is never readable through the API

The content, subject and template variables of a sensitive message SHALL NOT be returned by any
endpoint to any scope, before or after dispatch, and SHALL NOT be searchable. Template variables of
a sensitive message SHALL NOT be persisted.

#### Scenario: Fully privileged key

- **WHEN** an administrative key reads list, detail, status, content, events and statistics of a queued sensitive message
- **THEN** no response contains its code or subject, `subject` is `null` and the content endpoint reports `contentState` `sensitive` with null fields

#### Scenario: Search oracle

- **WHEN** a list search matches only a sensitive message's subject
- **THEN** the message is not returned

### Requirement: Content erased when delivery settles

The content of a sensitive message SHALL be erased in the same database transaction that settles it
as `sent`, `delivered`, `failed` or `delivery_unknown`. Lifecycle metadata and events SHALL remain,
plus a `content_purged` event. Content SHALL be kept while a retry may still need it.

#### Scenario: Accepted by the provider

- **WHEN** the provider accepts a sensitive message
- **THEN** it received the content exactly once, the stored subject, bodies and variables are gone, the status is `sent` and the events end with `content_purged`

#### Scenario: Ambiguous outcome

- **WHEN** the provider outcome is unknown
- **THEN** the status is `delivery_unknown`, the content is erased and the message is not resent

### Requirement: Expired messages are never sent

A message with a deadline SHALL NOT be handed to the provider at or after it. The deadline SHALL be
enforced at claim, before the send marker, in the send marker statement, when scheduling a retry, in
queued-message maintenance, in stale-claim reconciliation and in operator resend. An expired message
SHALL be failed with code `message_expired`.

#### Scenario: Delayed delivery

- **WHEN** a queue delivery arrives after the deadline
- **THEN** the provider is not called, the message is failed `message_expired` and acknowledged

#### Scenario: Retry beyond the deadline

- **WHEN** a retryable rejection would schedule a retry after the deadline
- **THEN** no retry is scheduled and the message is failed `message_expired`

#### Scenario: Ambiguous outcome is not reclassified

- **WHEN** a claim expired after a send had started and the deadline has also passed
- **THEN** the message is `delivery_unknown`, not `failed`, and is never resent automatically

#### Scenario: Operator replay

- **WHEN** an operator asks to resend a `delivery_unknown` message that is expired, sensitive or purged
- **THEN** nothing changes and the CLI states why

### Requirement: Separated, safe read contracts

`emails:read` endpoints SHALL return operational metadata only (no body, variables or idempotency
key) with an explicit `contentState` of `stored`, `sensitive` or `purged`. `GET /v1/emails/:id/status`
SHALL return lifecycle fields only. `GET /v1/emails/:id/content` SHALL require `emails:content` and
return content of non-sensitive, non-purged messages. Event payloads SHALL be limited to an
allow-list of short operational values. Every `/v1` response SHALL be `private, no-store`.

#### Scenario: Status for a sender key

- **WHEN** a sender key reads `/status`
- **THEN** the body has only id, status, sensitive, expiresAt, errorCode and timestamps

### Requirement: Sanitized errors and logs

Unexpected errors SHALL return a fixed `internal_error` envelope and SHALL log only the request ID,
project ID, route pattern, a stable code and the error name. Neither response nor log SHALL contain
exception messages, stack traces, rejected input, recipients, subjects, variables, codes, API keys or
Authorization headers. Validation errors SHALL report path, code and message only. Malformed JSON
SHALL be a fixed validation error.

#### Scenario: Storage failure with secrets in its message

- **WHEN** the database throws an error whose message contains an address, a code and a bearer token
- **THEN** the response and every captured log line contain none of them and still carry a request ID

### Requirement: Safe dashboard previews

The dashboard SHALL render stored HTML only inside a sandboxed iframe without script permissions and
with a Content-Security-Policy that denies every request, SHALL show distinct states for sensitive,
purged and restricted content without requesting protected content, and SHALL NOT take an API key
from its build environment in production builds.

#### Scenario: Hostile body

- **WHEN** a stored body contains scripts, event handlers, remote images, stylesheets or refresh redirects
- **THEN** they are stripped and the preview document forbids all network access
