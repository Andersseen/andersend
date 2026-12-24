# api-key-inventory Specification

## Purpose

Read-only view of the API keys, their permissions and their limits, without exposing a key.

## Requirements

### Requirement: Read-only key inventory

The dashboard SHALL list every key of the operator key's project with name, masked prefix, scopes,
creation, last use, active or revoked state and sending limits. It SHALL never show a key value or
hash, and SHALL offer no create, rotate or revoke operation.

#### Scenario: Several keys

- **WHEN** the project has an active and a revoked key
- **THEN** both are listed with their state

### Requirement: Effective sending limits

`GET /v1/api-keys` SHALL include an optional `sendLimits` object giving, for each per-key limit, the
effective value and whether it is a per-key override.

#### Scenario: Older server

- **WHEN** a response has no `sendLimits`
- **THEN** it still parses and the dashboard shows the limits as unavailable
