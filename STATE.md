# State

What is true today, and the only document that says so. Update it at the end of a session that
changes it; other documents link here instead of repeating it. `ROADMAP.md` says where the project
is headed and `context.md` why it is built this way.

**Last updated:** 2026-12-24

## In one paragraph

Everything is merged and tested. The API answers in production with a valid configuration, but
**nobody has confirmed a real email in an inbox**, the dashboard is closed until its sign-in is set
up, and the SDK is not on npm.

## What is live

| Piece        | In production                                                                                                                                                                                                                             | Checked                         |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| API          | `https://api.mail.andersseen.dev/health`: `ok`, `cloudflare`, configuration `valid`. **Which commit runs and whether migrations 0007-0009 are applied is unknown**: `pnpm api:status` tells you (from the next deploy on, the commit too) | 2026-12-24, public address only |
| Dashboard    | Deployed by CI on every merge. No public address, and it refuses every request until the owner follows [`docs/dashboard-access.md`](docs/dashboard-access.md)                                                                             | CI job only; no real session    |
| Landing page | `https://andersend-web.pages.dev`, deployed by CI on every merge                                                                                                                                                                          | 2026-12-24                      |
| SDK          | `@andersseen/andersend` 0.1.0 is **not published** (npm answers 404) and is `UNLICENSED`                                                                                                                                                  | 2026-12-24                      |

The API is deployed by hand. **Merging never deploys it**, so fixes to it reach production only with
the manual workflow or `pnpm deploy:api`.

## Waiting for the owner

1. Email Sending active for `andersseen.dev`, migrations applied, API deployed, one authorised smoke
   send **confirmed in an inbox**: [`docs/production-runbook.md`](docs/production-runbook.md).
2. Dashboard sign-in: [`docs/dashboard-access.md`](docs/dashboard-access.md).
3. SDK licence and first publication: [`docs/sdk-release.md`](docs/sdk-release.md).
4. After 1 and 3, the portfolio: [`docs/first-consumer-rollout.md`](docs/first-consumer-rollout.md).
5. After 1, review the `RETENTION_MODE=report` counts and set `enforce`.

## Audit of December 2026

Fixed, one pull request per phase: template sends never use example values (#17); addresses, sizes
and unknown fields are checked before accepting (#18); `send()` reports status and replay, and
`pnpm api-key:revoke` exists (#19); dashboard figures, previews, editor, accessibility and overflow
(#20); browser tests in three engines in CI (#21); prerendered landing page, real 404, share
metadata and `pnpm api:status` (#22); several projects in one dashboard, with one key each (#23).

When Cloudflare's daily quota runs out, a message waits and is tried every hour for up to 48 hours,
never past its deadline (needs an API deploy).

Proposed and not built: delivery and bounce status, archiving a used template instead of refusing to
delete it.

## Known gaps

- Emails stop at `sent`, which means accepted by Cloudflare, not delivered.
- While the daily quota is spent, waiting messages are not ordered or paced: each is tried hourly.
- An uncertain provider outcome becomes `delivery_unknown` and needs an operator
  (`pnpm queue:recovery`); there is no exactly-once delivery.
- Queued sensitive content is plaintext in D1 until delivery settles.
- Sending limits use fixed windows (up to twice the limit across a boundary) and do not cover
  unauthenticated traffic.
- API keys are managed with owner commands only, and a new project needs its key added to the
  dashboard by hand.
- The `main` ruleset requires only "Lint, typecheck, test, build", not the browser tests.
