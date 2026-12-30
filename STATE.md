# State

What is true today, and the only document that says so. Update it at the end of a session that
changes it; other documents link here instead of repeating it. `ROADMAP.md` says where the project
is headed and `context.md` why it is built this way.

**Last updated:** 2026-12-30

## In one paragraph

Everything is merged and tested. The API sends real email in production: on 2026-12-24 one message
reached a Gmail inbox with SPF, DKIM and DMARC passing. The dashboard is closed until its sign-in is
set up, and the SDK is not on npm.

## What is live

| Piece        | In production                                                                                                                                                                                                                                    | Checked                      |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------- |
| API          | `https://api.mail.andersseen.dev/health`: `ok`, `cloudflare`, configuration `valid`. Deployed by hand from `22d881128860` with every migration applied; one authorised email confirmed in an inbox. `pnpm api:status` says which commit runs now | 2026-12-24, by the owner     |
| Dashboard    | Deployed by CI on every merge. No public address, and it refuses every request until the owner follows [`docs/dashboard-access.md`](docs/dashboard-access.md)                                                                                    | CI job only; no real session |
| Landing page | `https://andersend-web.pages.dev`, deployed by CI on every merge                                                                                                                                                                                 | 2026-12-24                   |
| SDK          | `@andersseen/andersend` 0.1.0 is **not published** (npm answers 404); MIT, ready to publish                                                                                                                                                      | 2026-12-24                   |

The API is deployed by hand. **Merging never deploys it**, so fixes to it reach production only with
the manual workflow or `pnpm deploy:api`.

## Waiting for the owner

1. Deploy the API again to get the second audit's fixes:
   [`docs/production-runbook.md`](docs/production-runbook.md).
2. Dashboard sign-in: [`docs/dashboard-access.md`](docs/dashboard-access.md).
3. First publication of the SDK: [`docs/sdk-release.md`](docs/sdk-release.md).
4. After 3, the portfolio: [`docs/first-consumer-rollout.md`](docs/first-consumer-rollout.md).
5. Review the `RETENTION_MODE=report` counts and set `enforce`.
6. Landing page domain: [`docs/deployment.md`](docs/deployment.md#moving-the-landing-page-to-its-own-domain).

## Audit of December 2026

Fixed, one pull request per phase: template sends never use example values (#17); addresses, sizes
and unknown fields are checked before accepting (#18); `send()` reports status and replay, and
`pnpm api-key:revoke` exists (#19); dashboard figures, previews, editor, accessibility and overflow
(#20); browser tests in three engines in CI (#21); prerendered landing page, real 404, share
metadata and `pnpm api:status` (#22); several projects in one dashboard, with one key each (#23).

When Cloudflare's daily quota runs out, a message waits and is tried every hour for up to 48 hours,
never past its deadline.

Second audit, one pull request per phase, live once the API is deployed:

- A template send with an empty variable, or with a placeholder that cannot be filled such as
  `{{first-name}}`, is rejected, and so is saving such a template.
- The landing page says what works, what does not yet and what is not planned; the repository is MIT.
- A message whose deadline does not allow waiting for the daily quota keeps the quota as its reason.
- The dashboard shares the landing page's palette, logo and heading font (`packages/brand`), titles
  every page, and shows each email's status first.
- The landing page shows the dashboard, and its quick start ends with an email you can see locally.
- Browsers keep the landing page's hashed files for a year, `favicon.ico` exists, and its public
  address is written once (`apps/web/site.ts`).

Proposed and not built: documentation pages on the landing site, delivery and bounce status, and
archiving a used template instead of refusing to delete it.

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
