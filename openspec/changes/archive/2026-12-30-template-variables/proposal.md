## Why

`verificationUrl: ""` was accepted and the email went out without its link. `{{first-name}}`,
`{{user.name}}` and `{{#if a}}` reached the recipient as they are, because rendering only knows
`{{name}}`.

## What Changes

- A template send with an empty or blank variable that the template uses answers 422.
- Creating or editing a template with a placeholder that cannot be filled answers 422 naming it, and
  the dashboard editor shows it. Sending one stored before this rule answers 422.
- Only template text is checked, never values.

## Impact

- `packages/contracts`, `packages/email-core`, `apps/api`, `apps/dashboard`. The SDK applies the same
  rule in `templates.create()` and `templates.update()`.
- An application that sends an empty variable today gets 422 instead of 202.
- Not included: declaring a variable optional.
