## ADDED Requirements

### Requirement: Bodies generated from blocks

The API SHALL accept a `design` instead of `html` and `text` when a template is created or updated, and
SHALL store the bodies it generates from it. The same design SHALL always generate the same bodies.
Placeholders SHALL reach the bodies untouched.

#### Scenario: Create from blocks

- **WHEN** a template is created with a design whose text is `Hello **{{name}}**`
- **THEN** its `html` has `Hello <strong>{{name}}</strong>` and its `text` is `Hello {{name}}`

#### Scenario: Both at once

- **WHEN** a request has a design and also `html` or `text`
- **THEN** the answer is `422`

### Requirement: Bodies and blocks never differ

The API SHALL refuse with `409` an update of `html` or `text` for a template with a design, unless the
request also sends `design: null`. That SHALL remove the design and keep the current content.

#### Scenario: A client that does not know about blocks

- **WHEN** it updates only the `html` of a template made of blocks
- **THEN** nothing changes and the answer is `409`

### Requirement: Safe content

Links SHALL be web, mail or phone addresses, or start with a variable. Images SHALL be web addresses.
Text SHALL be escaped, and a design SHALL have some words for the plain-text body.

#### Scenario: A script as a link

- **WHEN** a button's address is `javascript:alert(1)`
- **THEN** the answer is `422` and names the block
