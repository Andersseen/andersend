## ADDED Requirements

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
