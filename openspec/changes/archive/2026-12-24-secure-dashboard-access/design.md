## Authentication flow

```text
Browser -> Cloudflare Access (login, session cookie)
        -> Dashboard Worker: verify Cf-Access-Jwt-Assertion, owner allow-list
             /bff/*  -> allow-listed call to the Andersend API with the operator key
             else    -> static assets
```

There is no dashboard session of its own: the Access session is the only one. The login page,
session duration and logout (`/cdn-cgi/access/logout`) belong to Access, so signing in never
depends on Andersend being able to send email.

## Decisions

1. **Verify the JWT in the Worker** (`jose`, the method Cloudflare documents): RS256 signature
   against `<team>/cdn-cgi/access/certs`, `iss`, `aud`, `exp`/`nbf`, `type: "app"`, and an `email`
   in `ACCESS_OWNER_EMAILS`. Only the `Cf-Access-Jwt-Assertion` header is read: not the cookie, and
   never `Cf-Access-Authenticated-User-Email`. Service tokens (no email) are refused. Access
   policies are the first gate; the allow-list is a second, so an over-broad policy is not enough.
2. **`run_worker_first: true`**: assets are gated too, so an alternative hostname cannot even load
   the SPA. `workers_dev: false`, `preview_urls: false`, and the request host must equal
   `DASHBOARD_ORIGIN`.
3. **Local mode needs three things**: `DASHBOARD_AUTH_MODE=local`, a loopback request host and a
   loopback API URL. It is not in `wrangler.jsonc`. A deployed Worker cannot reach a loopback API,
   so a stray variable cannot expose production data.
4. **Allow-list, not proxy**: each route names its method, path pattern, accepted query/body schema
   and response schema. The upstream origin comes from configuration. Redirects are not followed.
   Responses are re-serialised through `@andersseen/contracts`, which drops unknown fields.
5. **Dashboard-specific browser adapter** instead of the SDK: the SDK requires an API key by
   design and keeps that rule. The adapter has no credential.
6. **One administrative project**: whatever project the operator key belongs to. No browser input
   selects a project or credential.

## Authorization model

| Layer       | Decides                                                   |
| ----------- | --------------------------------------------------------- |
| Access      | who may reach the hostname                                |
| Worker      | is this a configured owner; which operations exist at all |
| API (scope) | what the operator key may do, per route (`requireScope`)  |
| API limits  | the operator key's sends are limited like any other key's |

Operator key scopes: `emails:send`, `emails:read`, `emails:content`, `templates:read`,
`templates:write`, `api-keys:read`, `stats:read`. The existing `admin` preset also works; it only
adds `emails:status`, which the dashboard does not use.

## Configuration

| Name                  | Kind   | Purpose                                                |
| --------------------- | ------ | ------------------------------------------------------ |
| `ACCESS_TEAM_DOMAIN`  | secret | `https://<team>.cloudflareaccess.com`                  |
| `ACCESS_AUD`          | secret | Access application audience tag                        |
| `ACCESS_OWNER_EMAILS` | secret | comma-separated owner identities                       |
| `DASHBOARD_ORIGIN`    | secret | the one approved origin                                |
| `ANDERSEND_API_KEY`   | secret | operator key                                           |
| `ANDERSEND_API_URL`   | var    | API origin (https; loopback http for development only) |

Secrets, not vars, because `wrangler deploy` replaces vars with the file's contents.

## Threat model

| Threat                                   | Control                                                   |
| ---------------------------------------- | --------------------------------------------------------- |
| Anonymous or forged identity             | JWT signature/issuer/audience/expiry in the Worker        |
| Another Access user                      | owner allow-list                                          |
| workers.dev / preview / origin bypass    | disabled routes, host check, JWT check on every request   |
| Key theft from bundle or browser storage | key only in the Worker; bundle scan in CI                 |
| Open proxy / SSRF                        | fixed upstream origin, anchored path patterns             |
| CSRF                                     | exact `Origin`, `Sec-Fetch-Site`, JSON + custom header    |
| Secrets in logs                          | log route name, status, duration only; no invocation logs |
| Sensitive content                        | API never returns it; schemas strip extras; `no-store`    |
| Misconfiguration                         | fail closed, names (not values) of missing settings       |

Residual: whoever controls the owner's identity provider account controls the dashboard; the
operator key can send email within its limits; a compromised dashboard Worker holds that key.

## Environments

- **Local**: `pnpm dev` runs the same Worker handler inside the Vite dev server, mock provider,
  seeded key. `wrangler dev` with `.dev.vars` runs it in workerd.
- **Production**: Access mode only. There are no preview environments.

## Deployment and rollback

Order: deploy the API with migrations 0007-0009 (which build is live is unverified, and an
older one will not satisfy the response schemas), create the operator key, create the Access application, set secrets, attach the
custom domain. Every intermediate state is closed, so the order affects availability, not exposure.

Rollback: `wrangler rollback` to a previous dashboard version restores a static bundle that holds
no production key. Revoke the operator key if the Worker is suspected compromised.
