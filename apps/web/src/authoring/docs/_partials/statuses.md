| Status             | Meaning                                                                     |
| ------------------ | --------------------------------------------------------------------------- |
| `queued`           | Stored, waiting to be sent or to be tried again                             |
| `processing`       | Being sent now                                                              |
| `sent`             | Cloudflare accepted it. It does not say whether it reached the inbox        |
| `failed`           | It was not sent, and it will not be                                         |
| `delivery_unknown` | Cloudflare may or may not have it. Andersend never sends it again by itself |
| `delivered`        | Only on your computer, from the mock provider                               |

### Delivered or bounced

`status` ends when Cloudflare accepts the email. What each recipient's server did next is in `delivery`:

```json
{
  "status": "sent",
  "delivery": {
    "summary": "not_delivered",
    "recipients": [
      { "field": "to", "position": 0, "result": "bounced", "code": "5.1.1", "at": "2026-12-30T22:51:49.162Z" }
    ]
  }
}
```

| `summary`       | Meaning                                                                |
| --------------- | ---------------------------------------------------------------------- |
| `pending`       | A server asked to wait, and Cloudflare keeps trying                    |
| `delivered`     | Every server accepted it. It can still be in the spam folder           |
| `not_delivered` | Every server returned it, or Cloudflare gave up                        |
| `partial`       | Some servers accepted it, and others have not or returned it           |
| `complained`    | A recipient marked it as spam                                          |

`null` means there is no news yet. On your computer it is always `null`.
