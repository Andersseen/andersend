## Why

In production a successful email stays at `sent`, but the dashboard counted only `delivered`: its
rate was always 0 % and its chart empty. The previews dropped inline styles, so they did not show
the email that is sent, and variable fields had no name of their own for a screen reader.

## What Changes

- `GET /v1/stats` adds `acceptedRate`; `deliveryRate` keeps its meaning.
- One sandboxed preview component for the three pages that show email HTML.
- The template editor has a field per variable in the content and warns about unsaved changes.
- Every page fits at 360 and 1280 px and passes axe in both color schemes.

`acceptedRate` is optional in the contract because the dashboard deploys on merge and the API by hand.

## Non-goals

Delivery confirmation and bounces, and managing several projects: both need a decision first.
