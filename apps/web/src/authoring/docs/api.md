---
title: HTTP API
description: Every request, status and error, for any language that can make an HTTP call.
group: Guides
order: 3
---

Send JSON over HTTPS with your key in the `Authorization` header. Call it only from a server.

## Send an email

::source{file="src/docs-snippets/http.ts" region="http" title="send.server.ts"}

`202` means the email is stored and queued. The answer is `{ "id": "email_…", "status": "queued" }`.

| Field                   | Notes                                                                            |
| ----------------------- | -------------------------------------------------------------------------------- |
| `from`                  | `user@example.com` or `Name <user@example.com>`. No commas or quotes in the name |
| `to`, `cc`, `bcc`       | Lists. At most 50 addresses among the three                                      |
| `replyTo`               | Optional                                                                         |
| `subject`               | Up to 998 characters                                                             |
| `html`, `text`          | Up to 500 000 characters each                                                    |
| `template`, `variables` | A template's slug and its values, instead of the subject and the bodies          |
| `sensitive`             | `true` for codes and links that give access                                      |
| `expiresInSeconds`      | The email is never sent after this time                                          |

An unknown field, such as `attachments`, is an error: it is not ignored.

## Retries

Send an `Idempotency-Key` header with every message, and the same one on every retry.

- Same key, same message: you get the original `id` and the header `Idempotent-Replayed: true`. Nothing is sent again.
- Same key, different message: `409`.
- No key: each request is a new email.

## Statuses

`GET /v1/emails/:id/status` answers without recipients, subject or text, so a sender key is enough.

::include{file="/_partials/statuses.md"}

Andersend retries only what is safe to repeat, up to three times. When Cloudflare's daily quota runs out, the email waits and is tried every hour for up to 48 hours, never past `expiresInSeconds`.

## Templates

Send `template` and `variables`:

```json
{
  "from": "Acme <no-reply@example.com>",
  "to": ["user@example.com"],
  "template": "welcome",
  "variables": { "name": "Ana" }
}
```

Every `{{variable}}` in the template needs a value. If one is missing or empty, the answer is `422` with its name, and nothing is sent. Names use letters, numbers and `_`.

## Endpoints and permissions

| Request                      | Permission        |
| ---------------------------- | ----------------- |
| `POST /v1/emails`            | `emails:send`     |
| `GET /v1/emails/:id/status`  | `emails:status`   |
| `GET /v1/emails`             | `emails:read`     |
| `GET /v1/emails/:id`         | `emails:read`     |
| `GET /v1/emails/:id/events`  | `emails:read`     |
| `GET /v1/emails/:id/content` | `emails:content`  |
| `GET /v1/templates`          | `templates:read`  |
| `POST /v1/templates`         | `templates:write` |
| `PUT /v1/templates/:id`      | `templates:write` |
| `DELETE /v1/templates/:id`   | `templates:write` |
| `GET /v1/stats`              | `stats:read`      |
| `GET /v1/api-keys`           | `api-keys:read`   |
| `GET /health`                | none              |

The `sender` preset has the first two. Give each application its own key, so revoking one stops only that application.

## Errors

```json
{ "error": { "code": "validation_error", "message": "…", "requestId": "…", "details": [] } }
```

| Code                   | HTTP | What to do                                                      |
| ---------------------- | ---- | --------------------------------------------------------------- |
| `unauthorized`         | 401  | Check the key: it is wrong or revoked                           |
| `forbidden`            | 403  | The key lacks the permission, or `from` is not allowed          |
| `not_found`            | 404  | That `id` does not exist in the key's project                   |
| `conflict`             | 409  | The idempotency key belongs to a different message              |
| `validation_error`     | 422  | `details` names the wrong fields, never their values            |
| `rate_limited`         | 429  | Wait the seconds in `Retry-After`, then retry with the same key |
| `internal_error`       | 500  | Retry with the same key                                         |
| `provider_unavailable` | 503  | Retry later with the same key                                   |

## Limits

These are the defaults, and you can change them on your copy:

| Limit                       | Default |
| --------------------------- | ------- |
| Requests per key and minute | 30      |
| Emails per key and hour     | 20      |
| Emails per key and day      | 100     |
| Emails per project and day  | 200     |

A replay counts as a request, not as a new email. If the counters cannot be read, Andersend answers `503` instead of sending without a limit.
