# delivery-results Specification

## Purpose

Say what happened to an email after the provider accepted it, for each recipient, without guessing and
without keeping personal data for it.

## Requirements

### Requirement: Result per recipient

The API SHALL store what each recipient's mail server did with an accepted email, as reported by the
provider, and SHALL expose it as `delivery` without changing `status`. An API without news SHALL
answer `null`.

#### Scenario: A bounce after acceptance

- **WHEN** the provider reports that the only recipient bounced with `5.1.1`
- **THEN** `status` stays `sent`, `delivery.summary` is `not_delivered` and the recipient has the code

#### Scenario: Several recipients

- **WHEN** one recipient's server accepts and another's returns it
- **THEN** `delivery.summary` is `partial` and each recipient has its own result

### Requirement: Order and repetition

The stored result SHALL be the same in any order of arrival: a complaint always wins, a final result
replaces a deferral, a deferral never replaces a final result, and the later of two final results
wins. A repeated event SHALL change nothing.

#### Scenario: An old event arrives late

- **WHEN** a bounce dated 11:00 is stored and a delivery dated 10:00 arrives
- **THEN** the result stays `bounced`

### Requirement: Safe attribution

An event SHALL be matched only by the provider's message identifier, and to a recipient only by the
email's stored addresses. An unknown identifier SHALL be tried again for a few minutes and then
dropped. An event that fits two emails, or no recipient, SHALL be dropped.

#### Scenario: The event arrives first

- **WHEN** an event arrives before the identifier has been stored
- **THEN** it is tried again and applied once the identifier exists

### Requirement: Delivery privacy

Addresses, subjects and server replies in an event SHALL NOT be stored or logged. A recipient SHALL be
identified by its field and position in the email.

#### Scenario: A reply that repeats the address

- **WHEN** a bounce carries the server's reply with the address in it
- **THEN** only the SMTP code is kept
