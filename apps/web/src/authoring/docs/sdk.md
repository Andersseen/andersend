---
title: SDK
description: The TypeScript client, from the first send to retries, statuses and sign-in codes.
group: Guides
order: 2
---

`@andersseen/andersend` is a small client built on `fetch`. It runs in Node.js 22 or newer, Cloudflare Workers and Analog server routes. It is ESM only.

> [!CAUTION]
> The API key is a server-side secret. Never put it in code that reaches a browser, nor in a variable whose name starts with `VITE_` or `PUBLIC_`.

## Install

::include{file="/_partials/install.md"}

## Send

::source{file="src/docs-snippets/send.ts" region="send" title="welcome.server.ts"}

`send()` returns the `id`, the `status` and `replayed`. When it resolves, Andersend has stored the email and will send it. It has not been delivered yet.

| Option        | Default                           | Meaning                                             |
| ------------- | --------------------------------- | --------------------------------------------------- |
| `apiKey`      | required                          | Your sender key                                     |
| `baseUrl`     | `https://api.mail.andersseen.dev` | Your API. Must be `https://`, except on `localhost` |
| `defaultFrom` | the API's own sender              | Used when a message has no `from`                   |
| `timeoutMs`   | `30000`                           | Limit for each request                              |
| `fetch`       | the global one                    | Replace it in tests                                 |

| Message field      | Notes                                                                 |
| ------------------ | --------------------------------------------------------------------- |
| `to`               | One plain address                                                     |
| `subject`, `text`  | Required. `html` is optional and goes with `text`                     |
| `from`, `replyTo`  | Optional. `from` must be an address your API allows                   |
| `idempotencyKey`   | 1 to 255 visible ASCII characters                                     |
| `sensitive`        | `true` for codes and links that give access                           |
| `expiresInSeconds` | 30 to 604800. For sensitive messages, up to 86400, and 900 by default |

To send to several recipients or use a template, call `andersend.emails.send()`, which takes the same body as the [HTTP API](/docs/api#send-an-email).

## One key per message

Give each message its own `idempotencyKey` and use the same one on every retry. Build it from something you already have, such as `welcome:${user.id}`. A retry with the same key never sends a second email. A new key does.

If the earlier message had already failed, the retry says so: `replayed` is `true` and `status` is `failed`. Nothing was sent, then or now. Fix the cause and send again with a new key.

## Ask what happened

::source{file="src/docs-snippets/send.ts" region="status" title="outcome.server.ts"}

::include{file="/_partials/statuses.md"}

## Retry

The SDK never retries by itself. Every error has `retryable`, and this is all a retry needs:

::source{file="src/docs-snippets/retry.ts" region="retry" title="send-with-retry.server.ts"}

A timeout does not mean the email was not accepted. That is why the retry must use the same `idempotencyKey`.

| Error                        | When                                                      | Retry   |
| ---------------------------- | --------------------------------------------------------- | ------- |
| `AndersendConfigError`       | Bad `apiKey`, `baseUrl` or `timeoutMs`                    | No      |
| `AndersendInvalidInputError` | Something in the message is wrong, or its key was reused  | No      |
| `AndersendAuthError`         | Wrong or revoked key, missing permission, wrong `baseUrl` | No      |
| `AndersendRateLimitError`    | Over the limit. Wait `retryAfterSeconds`                  | Yes     |
| `AndersendProviderError`     | Server error, timeout or network failure                  | Usually |

Error messages never contain the key, the recipient, the subject or the text, so they are safe to log.

## Codes and reset links

::source{file="src/docs-snippets/send.ts" region="sensitive" title="login-code.server.ts"}

With `sensitive: true` the content cannot be read back through the API or the dashboard, and it is erased when sending ends. It is never sent after `expiresInSeconds`.

## In a Cloudflare Worker

Save the key with `wrangler secret put ANDERSEND_API_KEY`.

::source{file="src/docs-snippets/worker.ts" region="worker" title="worker.ts"}

## Versions

The package follows semantic versioning. While it is `0.x`, a minor version may break something, and the [changelog](https://github.com/Andersseen/andersend/blob/main/packages/sdk/CHANGELOG.md) says what. Pin it with `~`.
