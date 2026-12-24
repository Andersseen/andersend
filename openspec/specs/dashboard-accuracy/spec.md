# dashboard-accuracy Specification

## Purpose

The dashboard shows what really happened and what is really sent.

## Requirements

### Requirement: Accepted rate

`GET /v1/stats` SHALL report the percentage accepted by the provider (`sent` or `delivered`) among
emails whose result is known, and `null` when there is none.

#### Scenario: Only `sent` emails

- **WHEN** every email is `sent`
- **THEN** `acceptedRate` is 100

#### Scenario: Pending and unknown outcomes

- **WHEN** some emails are queued or have an unknown outcome
- **THEN** they do not change the rate

### Requirement: Faithful and isolated preview

The dashboard SHALL show email HTML with its inline styles, inside a sandboxed frame that can
neither run scripts nor make requests.

#### Scenario: Styled template

- **WHEN** a template uses inline styles
- **THEN** the preview keeps them on every page that shows it

### Requirement: Unsaved template changes

The editor SHALL ask before leaving a template with unsaved changes.

#### Scenario: Leaving

- **WHEN** the owner navigates away or closes the tab after editing
- **THEN** they are warned, and can stay without losing the text
