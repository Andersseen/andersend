## ADDED Requirements

### Requirement: Every used variable has a value

A template send SHALL be rejected with 422 when a variable the template uses is supplied empty or with
only white space. The response SHALL name the variables and never a value.

#### Scenario: Empty value

- **WHEN** `verificationUrl` is `""` or only spaces and the template uses it
- **THEN** the API answers 422 `empty_variable` for that name and stores nothing

#### Scenario: Falsy values that are not empty

- **WHEN** a variable is `0` or `false`
- **THEN** the send is accepted

### Requirement: Only placeholders that can be filled

Creating or editing a template SHALL be rejected with 422 when its subject, HTML or text contains a
placeholder other than `{{name}}` with letters, numbers and `_`. Sending a stored template that contains
one SHALL be rejected with 422, except in the parts the request replaces. Values SHALL NOT be checked.

#### Scenario: Unsupported placeholder

- **WHEN** a template contains `{{first-name}}`, `{{user.name}}` or `{{#if a}}`
- **THEN** the API answers 422 naming the placeholder and the part, and the editor shows the same

#### Scenario: Braces in a value

- **WHEN** a supplied value contains `{{`
- **THEN** the send is accepted and the value is delivered as it is
