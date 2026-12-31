## MODIFIED Requirements

### Requirement: Status semantics

Provider acceptance SHALL be recorded as `sent`; the status `delivered` SHALL only be set by the mock
provider. What the recipients' servers did is reported separately (see `delivery-results`).

#### Scenario: Cloudflare accepts a send

- **WHEN** the binding returns a `messageId`
- **THEN** the email is `sent` with that `providerMessageId`, never `delivered`
