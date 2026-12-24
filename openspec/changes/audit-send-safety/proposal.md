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

## Decisions

- **Unknown variables are accepted.** A misspelled name already fails, because the variable it should
  have been is missing. Rejecting extras would break a running consumer whenever the owner removes a
  placeholder from a template.

## Non-goals

Queue, retry and idempotency design. Previews keep using the examples.
