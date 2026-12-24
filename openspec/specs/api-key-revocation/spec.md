# api-key-revocation Specification

## Purpose

Withdraw one API key safely.

## Requirements

### Requirement: Safe key revocation

Owner tooling SHALL revoke exactly one active key of one project, and SHALL change nothing without
`--apply`.

#### Scenario: Ambiguous name

- **WHEN** two active keys share the name
- **THEN** nothing changes and the prefixes are listed

#### Scenario: Revoked key

- **WHEN** a request uses a revoked key
- **THEN** the API answers 401
