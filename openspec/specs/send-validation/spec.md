# send-validation Specification

## Purpose

Refuse, before accepting it, a request that could never be delivered.

## Requirements

### Requirement: Accepted requests are sendable

The API SHALL answer 422, and store nothing, for a request with an address the provider adapter
cannot parse, more than 50 recipients in total, control characters in the subject, more than
1,500,000 bytes of rendered content or an unknown field.

#### Scenario: Comma in a display name

- **WHEN** a recipient is `Pérez, Ana <ana@x.com>`
- **THEN** the API answers 422 instead of accepting a message that fails in the queue

#### Scenario: Older stored address

- **WHEN** a stored email holds an address the current rule rejects
- **THEN** reading it still succeeds

### Requirement: Template conflicts are explicit

The API SHALL answer 409 for a repeated slug and for deleting a template that stored emails use.

#### Scenario: Used template

- **WHEN** a template referenced by a stored email is deleted
- **THEN** the API answers 409 and the template remains
