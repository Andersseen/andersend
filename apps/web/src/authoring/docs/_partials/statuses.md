| Status             | Meaning                                                                     |
| ------------------ | --------------------------------------------------------------------------- |
| `queued`           | Stored, waiting to be sent or to be tried again                             |
| `processing`       | Being sent now                                                              |
| `sent`             | Cloudflare accepted it. It does not say whether it reached the inbox        |
| `failed`           | It was not sent, and it will not be                                         |
| `delivery_unknown` | Cloudflare may or may not have it. Andersend never sends it again by itself |
| `delivered`        | Only on your computer, from the mock provider                               |
