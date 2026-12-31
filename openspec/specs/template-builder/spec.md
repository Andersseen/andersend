# template-builder Specification

## Purpose

Write an email without writing HTML, and get one that works in the usual mail clients.

## Requirements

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

### Requirement: Block editor

The dashboard SHALL create templates and edit their blocks: add, change, reorder, duplicate and delete.
Everything the pointer does SHALL also work with the keyboard, and a move SHALL be announced and keep
the focus. A deleted block SHALL be recoverable until the list changes again.

#### Scenario: Reorder with the keyboard

- **WHEN** the second block is moved up with its button
- **THEN** it is the first, its new place is announced, and the focus stays on that block

#### Scenario: Unfinished block

- **WHEN** a button without an address is saved
- **THEN** nothing is sent, and that block opens with the problem next to the field

### Requirement: Preview and test email

The preview SHALL show the unsaved email with its example values, at the width of a desktop and of a
phone. Images SHALL load only in the preview of a template made of blocks; no other preview SHALL make
a request. A test email SHALL send that same content to one address, only when somebody asks for it and
every variable has an example.

#### Scenario: Missing example

- **WHEN** a test is asked for and a variable has no example
- **THEN** nothing is sent, and the variable is named
