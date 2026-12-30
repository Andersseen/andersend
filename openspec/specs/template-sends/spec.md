# template-sends Specification

## Purpose

Send with a template without ever sending its example values, a gap or an unfilled placeholder.

## Requirements

### Requirement: Example values are never sent

A template send SHALL render only variables supplied by the request. Example values stored with a
template SHALL be used only by previews.

#### Scenario: Missing variable

- **WHEN** a request omits or misspells a variable used by the template
- **THEN** the API answers 422 `validation_error` naming the missing variables, never a value, and stores nothing

#### Scenario: Replaced part

- **WHEN** the request supplies its own `subject`, `html` or `text`
- **THEN** variables used only by that part of the template are not required

#### Scenario: Extra variable

- **WHEN** a request supplies a variable the template does not use
- **THEN** the send is accepted and the extra variable is ignored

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

### Requirement: The rendered subject is valid

The API SHALL reject with 422 a final subject that is empty, longer than 998 characters or contains
control characters.

#### Scenario: Line break in a variable

- **WHEN** a subject variable contains CR or LF
- **THEN** the send is rejected and the value is not echoed
