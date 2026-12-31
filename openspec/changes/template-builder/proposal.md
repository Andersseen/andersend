## Why

Writing an email's HTML by hand is slow, and what looks right in a browser breaks in Outlook. The owner
approved a builder made of blocks on 2026-12-31.

## What Changes

- A template may have a `design`: a list of blocks and a theme (migration 0011). The API generates `html`
  and `text` from it, so sending, retries and the SDK's `send()` do not change.
- The dashboard edits those blocks, with a phone and a desktop preview.

## Decisions

- **Images are addresses of published files.** Uploading needs public storage and a retention rule, so
  it can come later.
- **Turning a template into HTML has no way back.** Editing both would let one erase the other: the API
  refuses `html` or `text` for a template with a design (`409`) unless it sends `design: null`.
- **Our own renderer**, for eight kinds of block. The known libraries need React or bring their own
  language.
- **Text uses four marks** (bold, italic, links and lists) in plain text, not rich HTML. Nothing has to
  be sanitised, and the plain-text body comes from the same source.
- **Existing templates stay as HTML.** They are not converted.

## Impact

- `packages/contracts`, `packages/email-core`, `packages/database`, `apps/api`, `packages/sdk`,
  `apps/dashboard`.
- The owner applies the migration before deploying the API.
