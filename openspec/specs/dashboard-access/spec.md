# dashboard-access Specification

## Purpose

Only the owner reaches the dashboard, and the browser never holds an API key.

## Requirements

### Requirement: Fail-closed owner authentication

Outside local mode the dashboard Worker SHALL serve nothing, static assets included, unless the
request carries a valid Cloudflare Access application token for a configured owner on the approved
origin.

#### Scenario: Missing or invalid identity

- **WHEN** the token is absent, malformed, wrongly signed, expired, or has another issuer or audience
- **THEN** the answer is 401 and no upstream request is made

#### Scenario: Not an owner

- **WHEN** a valid token names an identity that is not configured
- **THEN** the answer is 403

#### Scenario: Forged identity header

- **WHEN** a request carries only `Cf-Access-Authenticated-User-Email`
- **THEN** the answer is 401

#### Scenario: Alternative host

- **WHEN** a valid token arrives on a host other than `DASHBOARD_ORIGIN`
- **THEN** the answer is 403

#### Scenario: Missing configuration

- **WHEN** any required authentication setting is absent or malformed
- **THEN** every request is answered 503

### Requirement: Local mode isolation

The authentication bypass SHALL apply only when local mode is set AND the request host AND the API
URL are loopback.

#### Scenario: Local mode on a public host

- **WHEN** local mode is set and the request host is not loopback
- **THEN** the request is refused

### Requirement: Allow-listed same-origin backend

The browser SHALL reach the API only through named `/bff` operations, and SHALL never receive or
send an Andersend API key.

#### Scenario: Unknown path or method

- **WHEN** a request names a path or method outside the allow-list
- **THEN** it is answered 404 or 405 without an upstream request

#### Scenario: Cross-origin write

- **WHEN** a state-changing request lacks the exact origin, the JSON content type or the dashboard header
- **THEN** it is answered 403 without an upstream request

#### Scenario: Upstream failure

- **WHEN** the API times out, errors, redirects, rejects the key or returns an unexpected body
- **THEN** the browser receives a fixed, sanitized error that contains no credential

### Requirement: Private responses

API responses and HTML SHALL be `private, no-store`, and logs SHALL contain no credential, token,
body or upstream error text.

#### Scenario: Cached page after logout

- **WHEN** an authenticated response is returned
- **THEN** it carries `Cache-Control: private, no-store`

### Requirement: One key per project

The dashboard SHALL use only the key of the project named in the address, SHALL show that project on
every page, and SHALL never choose or replace a project by itself.

#### Scenario: Named project

- **WHEN** a request names a configured project
- **THEN** only that project's key is used, and the browser never receives it

#### Scenario: Missing or unknown project

- **WHEN** several projects are configured and the request names none, or one that is not configured
- **THEN** it is answered 404 without an upstream request

#### Scenario: Malformed setting

- **WHEN** any entry is malformed or repeats a name or a key
- **THEN** the whole setting is reported as invalid and no key is used
