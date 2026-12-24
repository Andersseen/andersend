# template-sends Specification

## Purpose

Send with a template without ever sending its example values.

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
- **THEN** the send is accepted

### Requirement: The rendered subject is valid

The API SHALL reject with 422 a final subject that is empty, longer than 998 characters or contains
control characters.

#### Scenario: Line break in a variable

- **WHEN** a subject variable contains CR or LF
- **THEN** the send is rejected and the value is not echoed
