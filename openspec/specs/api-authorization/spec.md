# api-authorization Specification

## Purpose

API keys carry explicit, least-privilege permissions that are enforced server-side on every
protected endpoint, so a credential issued for one purpose cannot be used for another.

## Requirements

### Requirement: Scoped API keys

Each database-backed API key SHALL carry a list of scopes persisted with the key. Authentication
SHALL resolve the project, the key id and the scopes from storage only, never from request
parameters, headers or body.

#### Scenario: Permissions come from storage

- **WHEN** a request supplies `projectId`, `X-Project-Id` or `X-Scopes` values
- **THEN** none of them changes the project or the permissions of the authenticated key

### Requirement: Authorization on every protected endpoint

Every `/v1/*` route SHALL require named scopes through reusable middleware that runs after
authentication and before request validation. An authenticated key lacking a required scope SHALL
receive HTTP 403 with the typed `forbidden` error envelope; invalid, missing or revoked credentials
SHALL keep receiving HTTP 401.

#### Scenario: Single-scope keys reach only their endpoints

- **WHEN** a key holding exactly one scope calls every protected endpoint
- **THEN** only endpoints requiring that scope are reachable and every other returns 403

#### Scenario: No endpoint is guarded by authentication alone

- **WHEN** the application's routes are enumerated
- **THEN** each `/v1` route has a scope guard

#### Scenario: Authorization precedes validation

- **WHEN** an unauthorized key sends an invalid body
- **THEN** the response is 403, not a validation error

### Requirement: Fail-closed permission metadata

Unknown, wrongly typed or malformed permission metadata SHALL grant nothing. Keys with missing
(`NULL`) metadata SHALL be treated as the least-privilege `sender` preset, never as administrative.

#### Scenario: Unknown capabilities are denied

- **WHEN** a key lists `*`, `emails:*` or an invented scope
- **THEN** those entries grant nothing

#### Scenario: Corrupt metadata

- **WHEN** the stored scopes are not a JSON array of strings
- **THEN** every protected endpoint returns 403

### Requirement: Least-privilege transactional sender

The `sender` preset (`emails:send`, `emails:status`) SHALL allow submitting emails, replaying an
idempotent request and reading sanitized delivery status, and SHALL NOT allow reading message
history, content or events, template access, API key metadata or statistics.

#### Scenario: Sender sends with a stored template

- **WHEN** a sender key submits a message that names a template
- **THEN** it is accepted although the key cannot read templates

### Requirement: Project isolation

Authorization SHALL never widen project scope: a key of one project SHALL NOT read or modify another
project's records regardless of its scopes.

#### Scenario: Cross-project read

- **WHEN** an administrative key of project B requests an email of project A
- **THEN** the response is 404 on every email endpoint

### Requirement: Migration to least privilege

Migration 0008 SHALL assign the `sender` preset to every existing non-development key (including
revoked keys, without changing revocation) and full scopes to the seeded development key. Raising a
key's permissions SHALL require owner-operated tooling (`api-key:scopes`, dry run unless `--apply`);
no HTTP endpoint SHALL create or change keys. Development credentials SHALL remain refused in
production.

#### Scenario: Existing keys after the migration

- **WHEN** migration 0008 is applied to a database holding consumer, owner, revoked and development keys
- **THEN** the first three hold only send and status, revocation is unchanged, and the development key holds all scopes

### Requirement: Owner key tooling with secure defaults

`api-key:create` SHALL default to the `sender` preset, SHALL accept `--preset` or an explicit
`--scopes` list (not both), SHALL reject unknown scopes and SHALL warn when granting more than send
and status.

#### Scenario: Default creation

- **WHEN** a key is created without `--preset` or `--scopes`
- **THEN** it holds `emails:send` and `emails:status`
