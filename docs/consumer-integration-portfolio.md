# First consumer: portfolio contact form

Repository `Andersseen/new-portfolio` (verified `main` = `575f247f0164c37eb2d37bddd9f8a83077b9b0c0`,
Analog.js on a Cloudflare Worker, `wrangler.jsonc` name `andriipap-dev`). Route
`src/server/routes/api/send-email.post.ts` (public URL `/api/send-email`) currently calls
`https://api.resend.com/emails` with `RESEND_API_KEY`.

## Status

| Item                                     | State                                                                            |
| ---------------------------------------- | -------------------------------------------------------------------------------- |
| Migration code written and unit tested   | **yes** (patch below; 16 unit tests, typecheck pass, against the packed tarball) |
| SDK `@andersseen/andersend@0.1.0` on npm | **no** (`npm view` → 404, 2026-12-19)                                            |
| Portfolio branch/PR                      | **not created, on purpose** (see "Release gates")                                |
| Production API with limits deployed      | **no** (live `/health` has no `readiness` block)                                 |
| Inbox-confirmed delivery                 | **no**                                                                           |

## Release gates (why there is no portfolio PR yet)

The portfolio must depend on the **registry** package `@andersseen/andersend`. Committing a `file:`
tarball, a workspace link or `^0.1.0` of an unpublished version would break the portfolio's
`pnpm install --frozen-lockfile` and its Cloudflare build. So the migration is delivered as a
reviewed, tested patch: [`portfolio-migration/portfolio-contact-andersend.patch`](portfolio-migration/portfolio-contact-andersend.patch)
(applies cleanly to `575f247` with `git apply`). The precise blocker is: **`@andersseen/andersend`
is not published** (also: SDK license decision, `npm-release` environment, Trusted Publisher —
[`sdk-release.md`](sdk-release.md)). When it is published and the API is deployed and
inbox-verified:

```bash
cd new-portfolio && git switch -c feat/andersend-contact main
git apply /path/to/andersend/docs/portfolio-migration/portfolio-contact-andersend.patch
pnpm add @andersseen/andersend@0.1.0       # registry version only; commit package.json + lockfile
pnpm check && pnpm test && pnpm build && pnpm test:e2e
```

Do not merge or deploy it without the owner; nothing is deployed by this repository.

## What the patch does

- **Public endpoint unchanged**: same URL, same JSON in, same validation rules and error messages,
  same HTML escaping, same `{ error }` shape. Frontend/translations unchanged except an invisible
  honeypot input (`website`).
- **Andersend via the SDK, server-side only** (dynamic import in the Nitro route; never in the
  Angular bundle). `to` is server config (`CONTACT_TO`, default the existing address); `from` is
  `CONTACT_FROM` and must be allowed by Andersend's `ALLOWED_SENDERS`; `replyTo` is the validated
  visitor address; **both `text` and `html`** are sent; control characters are stripped from the
  subject.
- **Stable idempotency**: `portfolio-contact:<sha256(name,email,message)[0..40]>:<10-minute bucket>`,
  hashed so the key never contains the message. A double click, retry or reload-and-resubmit inside
  the window becomes one email. An identical resubmission after the window is a new message
  (documented limitation).
- **Error handling**: SDK errors are classified by their stable `kind`: rate limit → `429` (+
  `Retry-After`); timeout/network/5xx (ambiguous) → `503` "could not be confirmed, try again" (the
  retry is safe because of the key); auth/config → `500` generic; everything else `502` generic. No
  provider text, key or internal detail reaches the visitor.
- **Wording**: success body is `Message accepted for delivery` (was "Email sent successfully"):
  accepted for processing is not inbox delivery. The UI strings (`contact.sent`) are unchanged
  translations; revisit them only if you want the visitor-facing copy to hedge too.

## Public-form protection (Andersend's key limit is only the second line)

| Defence               | Implementation                                                                                                                                                                                                                |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Bounded body          | `Content-Length` and actual size ≤ 16 KiB → `413`                                                                                                                                                                             |
| Server validation     | unchanged rules; non-string/overlong fields → `400`                                                                                                                                                                           |
| Honeypot              | hidden `website` input; filled → fake success, nothing sent                                                                                                                                                                   |
| Request-rate limit    | Cloudflare Rate Limiting binding `CONTACT_LIMITER` (5 / 60 s per visitor); in-memory fallback in dev/tests                                                                                                                    |
| Visitor identity      | `cf-connecting-ip` from the **Cloudflare execution context only**; `X-Forwarded-For` and friends are never read; off Cloudflare all requests share one bucket                                                                 |
| Duplicate submissions | stable idempotency key (above)                                                                                                                                                                                                |
| Recipient control     | destination is server config; the body cannot carry `to`/`cc`/`bcc`                                                                                                                                                           |
| Turnstile             | **not added**: honeypot + rate limit + the 40/day Andersend allowance bound the damage without friction for real visitors. Re-evaluate if the honeypot stops being enough (it needs a site key, a secret and a client widget) |

Honest limits: Cloudflare's Rate Limiting binding is **approximate and per Cloudflare location**
(verified in its documentation; periods are 10 s or 60 s) and the in-memory fallback is per isolate:
both are brakes, not quotas. The strict, daily bound is Andersend's per-key allowance.

## Provider switch and rollback (temporary)

`CONTACT_EMAIL_PROVIDER` is read **before** sending: `resend` (default when unset, i.e. today's
behaviour) or `andersend`. A visitor's message goes through exactly one of them. There is **no
fallback on failure**: an Andersend timeout may have been accepted already, so falling back to Resend
could duplicate the message; the visitor is asked to retry instead.

| Step                       | Action                                                                                                                        |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Cut over (owner)           | set `ANDERSEND_API_URL`, `CONTACT_FROM` (vars), `ANDERSEND_API_KEY` (secret), then `CONTACT_EMAIL_PROVIDER=andersend`; deploy |
| Roll back (owner)          | set `CONTACT_EMAIL_PROVIDER=resend` (or delete it) and redeploy; `RESEND_API_KEY` must still exist                            |
| Finish (separate approval) | after the pilot is verified: delete the Resend branch, `RESEND_API_KEY`, `CONTACT_EMAIL_PROVIDER`                             |

## Tests

`src/server/utils/contact.spec.ts` (Vitest, deterministic, no network): validation parity and
honeypot, HTML escaping, plain-text part, single-line subject, key stability/content-binding,
valid send (one call, `replyTo`, `text`+`html`, key), provider failure / auth failure / timeout /
network / rate limit mapping without detail leakage and **without a second send**, limiter behaviour.
Existing Playwright `tests/contact.spec.ts` mocks `/api/send-email` and is unaffected.
Execution evidence (scratch clone of `575f247`, packed SDK installed there only): `tsc` clean,
`vitest` 16/16. **Not run** in this environment: `pnpm check:i18n` and `pnpm build` (both fetch remote
Glossa catalogs and fail with a TLS error, also without the patch) and Playwright. Run them in the
portfolio before opening the PR. No secrets are involved in the browser bundle: the new code is
under `src/server` and reads `process.env` only.

## Wrangler / secrets

`wrangler.jsonc` gains a `ratelimits` entry (`CONTACT_LIMITER`, namespace id `910001`, 5 per 60 s;
requires Wrangler ≥ 4.36). `ANDERSEND_API_KEY` is a Worker **secret** (`wrangler secret put`);
`ANDERSEND_API_URL`, `CONTACT_FROM`, `CONTACT_TO`, `CONTACT_EMAIL_PROVIDER` are plain vars. Mint the
key as in [`consumer-onboarding.md`](consumer-onboarding.md) (project `portfolio`, preset `sender`).
