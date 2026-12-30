# @andersseen/andersend

Typed, runtime-portable client for the [Andersend](https://github.com/Andersseen/andersend)
transactional email API. One `fetch`-based ESM package for Node.js, Cloudflare Workers and Analog.js
server routes. No Angular, Hono, Node-only modules or Cloudflare bindings required.

> **Status: not yet published to npm.** Version `0.1.0` is the first public version being
> prepared. Until the owner publishes it, install from a packed tarball (see
> [Install from a tarball](#install-from-a-tarball)). Production endpoint availability is tracked in
> the repository's `STATE.md`; local development against `wrangler dev` works today.

```bash
npm install @andersseen/andersend
```

## Quick start (Node.js)

```ts
import { createAndersendClient } from "@andersseen/andersend";

const andersend = createAndersendClient({
  apiKey: process.env.ANDERSEND_API_KEY!, // server-side secret, see "Security"
  defaultFrom: "Acme <no-reply@example.com>",
});

const { id } = await andersend.send({
  to: "user@example.com",
  subject: "Welcome",
  text: "Thanks for signing up.",
  idempotencyKey: `welcome:${userId}`,
});
// `id` means "durably accepted and queued", NOT "delivered". See "Delivery status".
```

## Supported runtimes

| Runtime                             | Status               | Evidence                                                                             |
| ----------------------------------- | -------------------- | ------------------------------------------------------------------------------------ |
| Node.js 22, 24                      | Supported            | Packed tarball imported and run on both in CI (`scripts/run-consumer-tests.mjs`)     |
| Cloudflare Workers                  | Supported            | Tarball bundled with esbuild (`platform: neutral`) and executed in Miniflare/workerd |
| Analog.js / Nitro server routes     | Supported            | Server-route fixture using only the public API                                       |
| TypeScript `Bundler` and `NodeNext` | Supported            | Fixtures compiled with `tsc` against the installed tarball                           |
| Browsers                            | **Not for API keys** | The code runs, but an API key must never be shipped to a browser                     |
| CommonJS `require()`                | Not provided         | ESM-only. Node 22+ can `require()` ESM; otherwise use `import()`                     |

The package uses only `fetch`, `Headers`, `Response`, `AbortController` and `setTimeout`.

## API

### `createAndersendClient(options)`

| Option        | Default                           | Meaning                                                                        |
| ------------- | --------------------------------- | ------------------------------------------------------------------------------ |
| `apiKey`      | required                          | API key (`Bearer`). Throws `AndersendConfigError` if empty or malformed.       |
| `baseUrl`     | `https://api.mail.andersseen.dev` | `https://` origin; `http://` only for `localhost`. Trailing slashes ignored.   |
| `defaultFrom` | API default sender                | Used when a message has no `from`. Must be allowed by the key's sender policy. |
| `timeoutMs`   | `30000`                           | Upper bound per HTTP request (max 600000). The SDK never retries by itself.    |
| `fetch`       | global `fetch`                    | Inject for tests or custom runtimes.                                           |

### `client.send(message, { signal? })` → `Promise<{ id, status, replayed }>`

| Field                   | Notes                                                                                          |
| ----------------------- | ---------------------------------------------------------------------------------------------- |
| `to`, `subject`, `text` | Required. `to` is one address. `text` is mandatory; `html` is optional.                        |
| `from`, `replyTo`       | Optional. `from` defaults to `defaultFrom`.                                                    |
| `idempotencyKey`        | 1–255 visible ASCII characters. One key per logical message. See [Idempotency](#idempotency).  |
| `sensitive`             | `true` for codes, reset and verification links. See [Sensitive messages](#sensitive-messages). |
| `expiresInSeconds`      | 30–604800; for sensitive messages 30–86400 (default 900).                                      |

The result has the message `id`, its `status` and `replayed` (whether an earlier message with the same
`idempotencyKey` was found, so nothing was sent). See [Idempotency](#idempotency).

`EmailSender` is the same call as a structural interface, so you can depend on a three-line type
instead of this package (see [ForgeCMS-style adapter](#forgecms-style-adapter)).

### Resources (need the matching key scope)

| Method                                                         | Scope            |
| -------------------------------------------------------------- | ---------------- |
| `emails.send(input)`                                           | `emails:send`    |
| `emails.getStatus(id)`                                         | `emails:status`  |
| `emails.get(id)`, `emails.list(query)`, `emails.getEvents(id)` | `emails:read`    |
| `emails.getContent(id)` (non-sensitive messages only)          | `emails:content` |
| `templates.*`, `stats.get()`, `apiKeys.list()`, `health.get()` | administrative   |

A least-privilege **sender** key holds `emails:send` and `emails:status`. Create one with
`pnpm api-key:scopes` in the Andersend repo (preset `sender`). Use a separate key per consumer.

## Delivery status

`send()` resolving means Andersend durably accepted the message. Delivery is asynchronous:

```ts
const s = await andersend.emails.getStatus(id); // needs emails:status only
// s.status: "queued" | "processing" | "sent" | "delivered" | "failed" | "delivery_unknown"
```

- `queued` / `processing`: in flight. `sent`: handed to the provider. `delivered`: confirmed.
- `failed`: definitively not sent. `delivery_unknown`: the provider outcome is ambiguous; Andersend
  never resends it automatically, and neither should you without an operator decision.
- `getStatus` never returns recipients, subject or body.

`status` ends when the provider accepts or refuses the message. What the recipients' servers did next is in
`delivery`, and changes later:

```ts
s.delivery?.summary; // "pending" | "delivered" | "not_delivered" | "partial" | "complained"
s.delivery?.recipients; // [{ field: "to", position: 0, result: "bounced", code: "5.1.1", at }]
```

- `delivered` means the recipient's server accepted it. It can still be in the spam folder.
- `null` means no news: it is too early, or the server does not receive delivery events.
- A bounce does not change `status`, which stays `sent`: the message did leave.

## Idempotency

Generate one stable key per logical message (for example `verify-email:${userId}:${tokenId}`,
or a UUID stored with the message) and reuse it for every retry of that message. The API
de-duplicates per project, so a retry never produces a second email. A new key per retry _does_
create a second email. Reusing a key with a different payload fails with HTTP 409
(`AndersendInvalidInputError`, `code: "conflict"`).

A retry returns the earlier message as it is now, and **that message may have failed**. Check it:

```ts
const result = await andersend.send({ ...message, idempotencyKey });
if (result.replayed && result.status === "failed") {
  // Nothing was sent, now or before. Retrying with this key returns the same failure: fix the cause
  // and send a new message with a new key.
}
```

Do not use a new key for `delivery_unknown`: that message may have reached the recipient.

## Errors

All errors extend `AndersendApiError` (`status`, `code`, `requestId?`). `client.send()` throws the
typed subclasses below, each with a `retryable` flag. Messages are fixed strings that never contain
the API key, recipients, subject or body, and `cause` is dropped.

| Class                        | When                                                                        | `retryable` |
| ---------------------------- | --------------------------------------------------------------------------- | ----------- |
| `AndersendConfigError`       | Bad `apiKey`/`baseUrl`/`timeoutMs` (thrown at construction)                 | no          |
| `AndersendInvalidInputError` | Local validation failed, or the API answered 4xx (409 → `code: "conflict"`) | no          |
| `AndersendAuthError`         | 401, 403 (missing scope/sender), 404 (wrong `baseUrl`)                      | no          |
| `AndersendRateLimitError`    | 429; `retryAfterSeconds` is `undefined` when not supplied                   | yes         |
| `AndersendProviderError`     | 5xx, `timeout`, `network_error`, `aborted`, `bad_response`                  | see below   |

**A timeout or network error does not mean the API did not accept the message.** The request may
have been processed before the connection failed. Retry only with the _same_ `idempotencyKey`;
without one, a retry can send a duplicate. `bad_response` (a 2xx the SDK could not read) is not
marked retryable; check `emails.getStatus`/the dashboard before deciding.

Rate limits: when a key exceeds its sending allowance the API answers `429` (`code: "rate_limited"`)
with `Retry-After`; the SDK surfaces it as `AndersendRateLimitError` with `retryAfterSeconds`. A
rejected send creates no email, so the caller may retry the same `idempotencyKey` after the delay;
a retry of an _already accepted_ message is a replay and never consumes the allowance again.

The SDK does **no** automatic retries. Caller-controlled retry:

```ts
import { AndersendProviderError, AndersendRateLimitError } from "@andersseen/andersend";

async function sendWithRetry(message: SendMessage & { idempotencyKey: string }) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await andersend.send(message);
    } catch (error) {
      const retryable =
        (error instanceof AndersendRateLimitError || error instanceof AndersendProviderError) &&
        error.retryable;
      if (!retryable || attempt === 3) throw error;
      const wait =
        error instanceof AndersendRateLimitError && error.retryAfterSeconds !== undefined
          ? error.retryAfterSeconds * 1000
          : 500 * 2 ** attempt;
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }
}
```

The resource client (`emails.*`, `templates.*`, ...) throws plain `AndersendApiError` for HTTP errors
(message bounded, control characters removed, API key redacted) and `AndersendProviderError` for
network failures, timeouts and malformed responses.

## Sensitive messages

Set `sensitive: true` for every authentication message (one-time code, magic link, password reset,
email verification). Andersend does not detect secrets for you. For sensitive messages the API
never exposes the content (`emails.getContent` returns null fields with `contentState: "sensitive"`),
stores no template variables, bounds the lifetime and erases the content once delivery settles.

```ts
await andersend.send({
  to: user.email,
  subject: "Your verification code",
  text: `Your code is ${code}. It expires in 10 minutes.`,
  sensitive: true,
  expiresInSeconds: 600, // match the lifetime of the code itself
  idempotencyKey: `verify:${user.id}:${challengeId}`,
  from: "Acme Security <auth@example.com>",
});
```

Never log the message, the code or the error's request payload. `AndersendSendError` messages are
safe to log; `requestId` helps support correlate a failure.

## Security

- **The API key is a server-side secret.** Never expose it through `VITE_*`, `PUBLIC_*`, Next/Nuxt
  public variables, client components or any bundle shipped to a browser. Create the client only in
  server code.
- Use a **least-privilege `sender` key per consumer**, and revoke it independently.
- `baseUrl` must be `https://` (localhost excepted) so the key never travels in cleartext.
- Store the key in: Node → environment variable / secret manager; Workers → `wrangler secret put
ANDERSEND_API_KEY`; Analog → server-only runtime config (`process.env`/`useRuntimeConfig()` in
  `src/server`), never `import.meta.env.VITE_*`.

## Examples

### Node.js transactional email

```ts
import { createAndersendClient, AndersendSendError } from "@andersseen/andersend";

const andersend = createAndersendClient({ apiKey: process.env.ANDERSEND_API_KEY! });

try {
  await andersend.send({
    to: "customer@example.com",
    subject: "Order #1042 confirmed",
    text: "Thanks for your order.",
    idempotencyKey: "order-confirmation:1042",
  });
} catch (error) {
  if (error instanceof AndersendSendError) {
    console.error(error.kind, error.code, error.requestId); // safe to log
  }
  throw error;
}
```

### Analog.js portfolio contact form (`src/server/routes/api/contact.post.ts`)

```ts
import { defineEventHandler, readBody, createError } from "h3";
import { createAndersendClient, AndersendSendError } from "@andersseen/andersend";

const andersend = createAndersendClient({ apiKey: process.env["ANDERSEND_API_KEY"]! });

export default defineEventHandler(async (event) => {
  const { name, email, message, submissionId } = await readBody(event);
  try {
    await andersend.send({
      to: "me@example.com",
      replyTo: email,
      subject: `Portfolio contact from ${String(name).slice(0, 80)}`,
      text: String(message).slice(0, 5000),
      idempotencyKey: `contact:${submissionId}`, // a double-submit sends one email
    });
    return { ok: true };
  } catch (error) {
    throw createError({
      statusCode: error instanceof AndersendSendError && error.retryable ? 503 : 502,
      statusMessage: "Could not send your message",
    });
  }
});
```

### Cloudflare Worker

```ts
import { createAndersendClient } from "@andersseen/andersend";

interface Env {
  ANDERSEND_API_KEY: string; // wrangler secret put ANDERSEND_API_KEY
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const andersend = createAndersendClient({ apiKey: env.ANDERSEND_API_KEY });
    const { id } = await andersend.send({
      to: "user@example.com",
      subject: "Hello from a Worker",
      text: "Sent with @andersseen/andersend.",
      idempotencyKey: request.headers.get("Idempotency-Key") ?? undefined,
    });
    return Response.json({ id }, { status: 202 });
  },
};
```

### ForgeCMS-style adapter

Depend on a structural type you own; the SDK satisfies it. Forward the policy fields explicitly so
authentication messages keep `sensitive` and `expiresInSeconds`:

```ts
// In the consumer (no import of @andersseen/andersend needed here)
export interface EmailSender {
  send(message: {
    to: string;
    subject: string;
    text: string;
    html?: string;
    sensitive?: boolean;
    expiresInSeconds?: number;
    idempotencyKey?: string;
  }): Promise<{ id: string }>;
}

// Composition root only
import { createAndersendClient } from "@andersseen/andersend";
const sender: EmailSender = createAndersendClient({ apiKey: env.ANDERSEND_API_KEY });

await sender.send({
  to: user.email,
  subject: "Verify your email",
  text: `Verify: ${link}`,
  sensitive: true,
  expiresInSeconds: 900,
  idempotencyKey: `verify:${user.id}:${tokenId}`,
});
```

### Delivery-status query with a sender key

```ts
const status = await andersend.emails.getStatus(id);
if (status.status === "failed") console.warn("not delivered", status.errorCode);
```

## Install from a tarball

```bash
# in the Andersend repo
pnpm --filter @andersseen/andersend build
pnpm --filter @andersseen/andersend pack:artifact   # prints packages/sdk/artifacts/<name>.tgz

# in your project
npm install /path/to/andersseen-andersend-0.1.0.tgz
```

## Versioning

SemVer. While `0.x`, minor releases may contain breaking changes (called out under **Changed** in
the [CHANGELOG](CHANGELOG.md)); patch releases only fix bugs. The public API is everything
exported from the package entry point: `createAndersendClient`, the error classes and their
fields, the exported types and constants, and the `EmailSender` shape. Anything else (including
`dist/` internals) is private. Pin an exact or `~` range during `0.x`.

| SDK version | Andersend API          |
| ----------- | ---------------------- |
| `0.1.x`     | `v1` (`/v1/emails`, …) |

## License

[MIT](LICENSE)
