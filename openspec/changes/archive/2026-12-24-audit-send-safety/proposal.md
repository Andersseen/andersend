## Why

An external audit of `773394b` found that `POST /v1/emails` rendered templates with
`{ ...template.variables, ...input.variables }`. `template.variables` are examples, so a missing or
misspelled variable sent the example ("Andrii", `https://mail.andersseen.dev/verify/abc123`) to a
real recipient with a 202.

## What Changes

- Sends render only the variables in the request. Missing ones answer 422 with their names. Parts the
  request replaces (`subject`, `html`, `text`) do not require their variables.
- The final subject is checked after rendering: not empty, at most 998 characters, no control
  characters.
- Inherited names (`{{constructor}}`) are missing variables, not code.
- The dashboard shows examples as placeholders and requires every variable.

- One address rule (`parseEmailAddress`) for requests, the SDK, the sender policy and the provider.
  Responses do not validate addresses, so older rows stay readable.
- At most 50 recipients in `to`, `cc` and `bcc` combined; strict request fields; no control characters
  in `subject`; 1,500,000 UTF-8 bytes of content after rendering (D1 rows hold 2,000,000).
- 409 for a repeated template slug and for deleting a template that stored emails use.

## Decisions

- **Quoted display names are not supported.** Cloudflare does not document how it escapes them.
- **A used template answers 409 on delete.** Archiving needs a migration and a new state; it can be
  added later without changing this answer.

- **Unknown variables are accepted.** A misspelled name already fails, because the variable it should
  have been is missing. Rejecting extras would break a running consumer whenever the owner removes a
  placeholder from a template.

## Non-goals

Queue, retry and idempotency design. Previews keep using the examples.
