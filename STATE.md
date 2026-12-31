# State

What is true today, and the only document that says so. Update it at the end of a session that
changes it; other documents link here instead of repeating it. `ROADMAP.md` says where the project
is headed and `context.md` why it is built this way.

**Last updated:** 2026-12-31

## In one paragraph

Everything is merged and tested. The API sends real email in production: on 2026-12-24 one message
reached a Gmail inbox with SPF, DKIM and DMARC passing. The dashboard is open to its owner behind
Cloudflare Access, and the SDK is not on npm.

## What is live

| Piece        | In production                                                                                                                                                                                                                                    | Checked                  |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------ |
| API          | `https://api.mail.andersseen.dev/health`: `ok`, `cloudflare`, configuration `valid`. Deployed by hand from `c68f3e8bea9c` with every migration applied; one authorised email confirmed in an inbox. `pnpm api:status` says which commit runs now | 2026-12-30, by the owner |
| Dashboard    | `https://mail.andersseen.dev`, behind Cloudflare Access for the owner only; deployed by CI on every merge. From outside, every address answers with the sign-in page                                                                             | 2026-12-30, by the owner |
| Landing page | `https://andersend.andersseen.dev`, deployed by CI on every merge                                                                                                                                                                                | 2026-12-30               |
| SDK          | `@andersseen/andersend` 0.1.0 is **not published** (npm answers 404); MIT, ready to publish                                                                                                                                                      | 2026-12-24               |

The API is deployed by hand. **Merging never deploys it**, so fixes to it reach production only with
the manual workflow or `pnpm deploy:api`.

## Waiting for the owner

1. Migrate and deploy the API ([`docs/deployment.md`](docs/deployment.md)): migration 0010 turns on
   delivery and bounce events (the queue and its subscription are ready), and 0011 templates made of
   blocks. Until then the dashboard cannot create or save those templates.
2. First publication of the SDK: [`docs/sdk-release.md`](docs/sdk-release.md).
3. After 2, the portfolio: [`docs/first-consumer-rollout.md`](docs/first-consumer-rollout.md).
4. Review the `RETENTION_MODE=report` counts and set `enforce`.

## Audit of December 2026

Fixed, one pull request per phase: template sends never use example values (#17); addresses, sizes
and unknown fields are checked before accepting (#18); `send()` reports status and replay, and
`pnpm api-key:revoke` exists (#19); dashboard figures, previews, editor, accessibility and overflow
(#20); browser tests in three engines in CI (#21); prerendered landing page, real 404, share
metadata and `pnpm api:status` (#22); several projects in one dashboard, with one key each (#23).

When Cloudflare's daily quota runs out, a message waits and is tried every hour for up to 48 hours,
never past its deadline.

Second audit, one pull request per phase, live since the API deployment of 2026-12-30:

- A template send with an empty variable, or with a placeholder that cannot be filled such as
  `{{first-name}}`, is rejected, and so is saving such a template.
- The landing page says what works, what does not yet and what is not planned; the repository is MIT.
- A message whose deadline does not allow waiting for the daily quota keeps the quota as its reason.
- The dashboard shares the landing page's palette, logo and heading font (`packages/brand`), titles
  every page, and shows each email's status first.
- The landing page shows the dashboard, and its quick start ends with an email you can see locally.
- Browsers keep the landing page's hashed files for a year, `favicon.ico` exists, and its public
  address is written once (`apps/web/site.ts`).
- The website has documentation at `/docs` (quick start, SDK, HTTP API), rendered by Doqs. Its code
  samples come from files that are type-checked (`apps/web/src/docs-snippets`).
- Built, and working once the owner completes the steps in
  [deployment.md](docs/deployment.md#delivery-and-bounce-events): each email says what every
  recipient's server did with it (`delivery` in the API, the SDK and the dashboard). A real email on
  2026-12-30 confirmed that Cloudflare's events carry the identifier Andersend stores.
- Built, and working once the API is deployed: templates made of blocks, with an editor in the
  dashboard, a phone and a desktop preview, and a test email. They have not been looked at in Gmail,
  Outlook or Apple Mail yet.

Proposed and not built: archiving a used template instead of refusing to delete it.

## Known gaps

- `status` stops at `sent`, which means accepted by Cloudflare. What came after is in `delivery`,
  which says "accepted by the recipient's server", never "in the inbox".
- While the daily quota is spent, waiting messages are not ordered or paced: each is tried hourly.
- An uncertain provider outcome becomes `delivery_unknown` and needs an operator
  (`pnpm queue:recovery`); there is no exactly-once delivery.
- Queued sensitive content is plaintext in D1 until delivery settles.
- Sending limits use fixed windows (up to twice the limit across a boundary) and do not cover
  unauthenticated traffic.
- API keys are managed with owner commands only, and a new project needs its key added to the
  dashboard by hand.
