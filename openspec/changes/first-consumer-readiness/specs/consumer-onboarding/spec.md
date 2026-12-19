## ADDED Requirements

### Requirement: Isolated least-privilege consumers

Each consuming application SHALL have its own project and its own `sender`-preset API key per
environment; an unrestricted administrator key SHALL NOT be shared between applications and
production credentials SHALL NOT be committed.

#### Scenario: Repeatable onboarding

- **WHEN** an owner follows `docs/consumer-onboarding.md` for a new application
- **THEN** it ends with a project, a sender key, an allowance, a server-side secret and a verification step, using only existing owner tooling

### Requirement: Evidence-separated milestones

Documentation SHALL distinguish engineering complete, SDK published, API deployed, inbox delivery
verified, first consumer integrated and first consumer deployed, and SHALL NOT mark an unverified
step complete.

#### Scenario: Unpublished SDK

- **WHEN** `@andersseen/andersend` is not on npm
- **THEN** no consumer repository receives a registry dependency, a local file dependency or a pinned unpublished version
