# HTTP API and SDK guide

How to call Andersend from another application: delivery semantics, idempotency, the raw HTTP
request and the SDK from a Cloudflare Worker. The SDK's full reference is
[`packages/sdk/README.md`](../packages/sdk/README.md); onboarding a new consumer (project, key,
limits) is [consumer-onboarding.md](consumer-onboarding.md).

## Reliability and idempotency

`202` from `POST /v1/emails` means the email is **durably accepted** (stored together with its
`queued` event and a publish intent in one D1 transaction). It does not mean Cloudflare accepted it
(`sent`) or that it reached an inbox.

- **Retrying one logical message → reuse the same `Idempotency-Key`.** Same project + same key +
  equivalent request returns the original `id` (header `Idempotent-Replayed: true`), even when the
  retries run concurrently; the same key with a different request returns `409 conflict`. Never
  generate a fresh key per retry — that creates a new email. Keys are 1–255 visible ASCII
  characters without spaces (a UUID per logical message is ideal), unique per project. Two requests
  are "equivalent" when they agree on the effective sender, the recipient sets (order ignored),
  `replyTo`, `subject`/`html`/`text`, and for templates the template slug and `variables`
  (template edits between retries do not matter; replays are never re-rendered). Requests without a
  key are never de-duplicated.
- **Statuses:** `queued` → `processing` → `sent` (provider accepted) → `delivered` (confirmed; only
  the mock provider sets it today) or `failed` (the provider definitively did not accept it).
  `delivery_unknown` means the provider call may or may not have been accepted (timeout, crash,
  lost result); Andersend does not retry it or call it failed, and an operator resolves it
  (`pnpm queue:recovery`, see `docs/production-runbook.md`).
- **Delivery:** what each recipient's server did after `sent` is in `delivery`, in
  `GET /v1/emails/:id/status`, `/v1/emails/:id` and `/v1/emails`. `summary` is `pending`, `delivered`,
  `not_delivered`, `partial` or `complained`; `recipients` lists only those with news, by `field` and
  `position` instead of address, with `result` (`deferred`, `delivered`, `bounced`, `failed`,
  `rejected`, `complained`), the SMTP `code` and the time. `null` means no news. `status` does not
  change with it.
- **Retries:** only provider rejections that are safe to replay (rate limiting, sending-not-ready)
  are retried automatically — at most 3 provider calls with 30 s / 60 s backoff. When
  Cloudflare's daily quota is spent, the email stays `queued` and is tried every hour for up to 48
  hours. Set `expiresInSeconds` if a late email is worse than none: it is never sent after that, and if
  there is no time for another try it fails at once with `e_daily_limit_exceeded`.
  Interrupted jobs
  that never started sending are recovered automatically by the cron dispatcher.
- **Limits:** no exactly-once guarantee (the provider offers no idempotency); the dispatcher runs
  every minute, so recovery latency is about a minute.

## Templates and variables

Send `template` (its slug) with `variables`. Every `{{variable}}` the template uses must be in the
request, with a value: a missing, misspelled, empty or blank one answers `422 validation_error` with
the **names** in `message` and `details` (`missing_variable` or `empty_variable`), and nothing is
stored. There are no optional variables. The example values saved with a template only appear
in previews. Variables the template does not use are ignored without a warning. If you replace a part with your own
`subject`, `html` or `text`, the variables of that part are not required. The final subject must not
be empty, exceed 998 characters or contain control characters.

A placeholder is `{{name}}`, with only letters, numbers and `_` in the name. Creating or editing a
template with anything else in double braces, such as `{{first-name}}`, `{{user.name}}`, `{{#if a}}`
or `{{{name}}}`, answers `422` saying which one. A template stored before this rule cannot be sent
until it is fixed (`unsupported_placeholder`). Only the template's own text is checked: a **value** may
contain braces. If CSS opens a block right before a variable, leave a space: `.a{ {{styles}} }`.

## What a send request may contain

`POST /v1/emails` rejects with `422` anything that could only fail later:

- **Addresses:** `user@example.com` or `Name <user@example.com>`. The name may not contain commas,
  semicolons, quotes or backslashes (write `Ana Pérez`, not `Pérez, Ana`).
- **Recipients:** at most 50 in `to`, `cc` and `bcc` combined.
- **Size:** `html` and `text` up to 500 000 characters each, and subject, bodies and variables up to
  1 500 000 UTF-8 bytes in total after rendering.
- **Fields:** unknown ones, such as `attachments` or `headers`, are an error. They used to be ignored.

Creating a template with a slug that already exists, or deleting a template that stored emails use,
answers `409 conflict`.

## Calling it from another project

Server-side only (never ship a key to a browser):

```ts
const response = await fetch("https://api.mail.andersseen.dev/v1/emails", {
  method: "POST",
  headers: {
    Authorization: `Bearer ${process.env.ANDERSEND_API_KEY}`,
    "Content-Type": "application/json",
    // ONE key per logical message, reused on every retry of that message (e.g. a UUID saved with
    // the form submission). A new key per retry would create a new email.
    "Idempotency-Key": messageId,
  },
  body: JSON.stringify({
    from: "hello@andersseen.dev",
    to: ["someone@example.com"],
    replyTo: "visitor@example.com",
    subject: "Hello",
    text: "Plain-text body",
  }),
});
// 202 → { id, status: "queued" }; poll GET /v1/emails/:id/status for the final status.
```

`from` must be on a domain onboarded in Cloudflare Email Sending. Browser origins that call the
API (e.g. the deployed dashboard) must be listed in `CORS_ORIGINS`; server-to-server callers don't
need to be.

## Use from a Cloudflare Worker

`@andersseen/andersend` (package docs: `packages/sdk/README.md`) needs only `fetch` (no Node built-ins, no sockets), so it runs unchanged in a
Worker. `client.send()` is the minimal "send one transactional email" call:

```ts
import {
  createAndersendClient,
  AndersendRateLimitError,
  AndersendSendError,
} from "@andersseen/andersend";

export default {
  async fetch(request: Request, env: { ANDERSEND_API_KEY: string }): Promise<Response> {
    const mail = createAndersendClient({
      apiKey: env.ANDERSEND_API_KEY, // wrangler secret, never a plain var
      defaultFrom: "ForgeCMS <login@forge.example.com>",
    });

    try {
      const { id } = await mail.send({
        to: "user@example.com",
        subject: "Your login code",
        text: "Your code is 482913. It expires in 10 minutes.", // text is mandatory, html optional
        idempotencyKey: `login:${userId}:${challengeId}`, // stable per logical message; reuse on retry
      });
      return Response.json({ id });
    } catch (error) {
      if (error instanceof AndersendRateLimitError)
        return new Response("Slow down", { status: 429 });
      if (error instanceof AndersendSendError && error.retryable)
        return new Response("Try again", { status: 503 });
      throw error;
    }
  },
};
```

Consumers that don't want to import the library can depend on this structural type; the client
satisfies it:

```ts
interface EmailSender {
  send(message: {
    to: string;
    subject: string;
    text: string;
    html?: string;
  }): Promise<{ id: string }>;
}
```

`send()` resolves with `{ id, status, replayed }` once the API has **accepted and queued** the message (status
`queued`); delivery to the provider happens afterwards, so a provider rejection shows up as status
`failed` on `GET /v1/emails/:id`, not as a thrown error. A retry with the same `idempotencyKey` has `replayed: true` and the current
`status`, which can already be `failed`.

**Errors** all extend `AndersendSendError` (itself an `AndersendApiError`) with `kind`, `retryable`,
`status` (`0` when there was no HTTP response) and `requestId`:

| Class                        | `kind`          | When                                                                | Retry? |
| ---------------------------- | --------------- | ------------------------------------------------------------------- | ------ |
| `AndersendInvalidInputError` | `invalid_input` | Bad address/subject/text, or API 400/409/422 (`fields` lists names) | No     |
| `AndersendAuthError`         | `auth_config`   | 401/403 (bad or revoked key), 404 (wrong `baseUrl`)                 | No     |
| `AndersendRateLimitError`    | `rate_limit`    | 429 (`retryAfterSeconds` from `Retry-After`)                        | Yes    |
| `AndersendProviderError`     | `provider`      | 5xx, 408, network failure, unreadable response                      | Mostly |

Error messages are fixed strings: they never contain the API key, recipients, subject or body, and
the SDK never logs anything and never retries by itself. Don't log the `text` you pass in either.
For login codes and reset links, send `sensitive: true` with an `expiresInSeconds` that matches the
token: the content is never exposed by a read endpoint and is erased once delivery settles. Other
messages keep their body in D1, readable only through `GET /v1/emails/:id/content` with the
`emails:content` scope.

**Sender domain (SPF / DKIM / DMARC).** Mail is only deliverable from a domain onboarded to
Cloudflare Email Sending (`npx wrangler email sending enable <domain>`, or the dashboard). That step
adds the SPF and DKIM records Cloudflare generates for the domain; copy them as shown rather than
writing them by hand. Add a DMARC record yourself, e.g. `_dmarc.<domain>` TXT
`v=DMARC1; p=quarantine; rua=mailto:dmarc-reports@<domain>` (start with `p=none` while checking
reports if you also send mail from that domain elsewhere). Use a recognisable sender name, always
send the plain-text part, and send only to real addresses while testing.

What `send()` validates: `to` is exactly one plain address (no lists, no display name), `subject` is
non-empty with no line breaks (header injection), `text` is non-blank, bodies are at most 500 000
characters, `from`/`replyTo` are well-formed addresses without control characters. What it does
**not** check: that DNS is configured or that the `from` domain is onboarded — the provider decides
that later, and a failure surfaces as status `failed` on the email.
