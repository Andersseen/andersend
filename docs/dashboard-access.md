# Dashboard authentication and deployment

The dashboard is an owner-only console. In production, Cloudflare Access signs the owner in and the
dashboard Worker verifies the result itself before serving anything. Design and threat model:
[`openspec/changes/secure-dashboard-access`](../openspec/changes/secure-dashboard-access/design.md).

```text
Browser -> Cloudflare Access -> Dashboard Worker (/bff/*) -> Andersend API -> D1 / Queues
```

The browser holds no API key. Andersend's own email delivery plays no part in signing in.

## Status

| Item                             | State                                                    |
| -------------------------------- | -------------------------------------------------------- |
| Authentication implementation    | done in code                                             |
| Local verification               | unit, integration and browser tests; simulated identity  |
| Cloudflare Access configuration  | **not done** (owner)                                     |
| Dashboard -> production API      | **not done** (needs a verified API deployment and a key) |
| Authenticated production session | **never verified**                                       |

A green "Deploy dashboard" CI job means the Worker was uploaded. It does not mean anyone can sign in.

## Local development

```bash
pnpm setup:local
pnpm dev
```

`pnpm dev` runs the Worker's handler inside the Vite server in local mode: no login, mock email,
seeded key, loopback only. To run the built Worker in workerd instead:

```bash
cp apps/dashboard/.dev.vars.example apps/dashboard/.dev.vars && pnpm --filter @andersseen/dashboard build && pnpm --filter @andersseen/dashboard exec wrangler dev
```

Local mode requires `DASHBOARD_AUTH_MODE=local`, a loopback request host and a loopback API URL.
Never set it on a deployed Worker.

## Owner setup for production

Merging deploys a closed dashboard: `workers_dev` and `preview_urls` are off, so it has no address,
and it answers 503 to everything until configured. The order below matters for availability; no
intermediate state exposes data.

1. **Deploy the API first** (migrations 0007-0009 and the current Worker): the
   [production runbook](production-runbook.md). The dashboard rejects responses from an older one. Which commit is live, and whether these
   migrations are applied, has not been verified.
2. **Create the operator key**, on the project whose mail the dashboard should manage. It is printed
   once. If that project is not the default, add `--project-slug <slug>`.

   ```bash
   pnpm api-key:create --name dashboard --remote --scopes emails:send,emails:read,emails:content,templates:read,templates:write,api-keys:read,stats:read
   ```

3. **Enable Zero Trust** on the Cloudflare account and note the team domain
   (`https://<team>.cloudflareaccess.com`). Pick a login method you can use when Andersend is down
   (an external identity provider, or Access one-time PIN, which Cloudflare sends itself).
4. **Create a self-hosted Access application** for the dashboard hostname (the intended one is
   `mail.andersseen.dev`), with one Allow policy listing your email. No bypass or "everyone" rules.
   Copy its Application Audience (AUD) tag. Choose a session duration.
5. **Set the Worker secrets**, from `apps/dashboard`. Each command prompts for the value.

   ```bash
   cd apps/dashboard && npx wrangler secret put ACCESS_TEAM_DOMAIN
   ```

   ```bash
   cd apps/dashboard && npx wrangler secret put ACCESS_AUD
   ```

   ```bash
   cd apps/dashboard && npx wrangler secret put ACCESS_OWNER_EMAILS
   ```

   ```bash
   cd apps/dashboard && npx wrangler secret put DASHBOARD_ORIGIN
   ```

   ```bash
   cd apps/dashboard && npx wrangler secret put ANDERSEND_API_KEY
   ```

   `DASHBOARD_ORIGIN` is the exact origin, for example `https://mail.andersseen.dev`.
   `ANDERSEND_API_URL` is already in `wrangler.jsonc`.

6. **Attach the hostname**, only after step 4: add to `apps/dashboard/wrangler.jsonc` and merge.

   ```jsonc
   "routes": [{ "pattern": "mail.andersseen.dev", "custom_domain": true }],
   ```

7. **Verify**, and record the result in [STATE.md](../STATE.md):
   - a private window is sent to the Access login;
   - signing in shows your address in the header and real statistics;
   - another account is refused;
   - "Sign out" ends the session;
   - the old `workers.dev` address and any version URL do not serve the app.

No CORS change is needed on the API: the Worker calls it server to server.

## Troubleshooting

| You see                               | Cause                                        |
| ------------------------------------- | -------------------------------------------- |
| 503 "closed until it is configured"   | the named setting is missing or malformed    |
| 401 after signing in                  | wrong `ACCESS_AUD` or team domain            |
| 403 "not allowed"                     | the address is not in `ACCESS_OWNER_EMAILS`  |
| 403 "not the approved address"        | the host differs from `DASHBOARD_ORIGIN`     |
| "API connection not configured"       | `ANDERSEND_API_KEY` or `ANDERSEND_API_URL`   |
| "rejected the dashboard's credential" | the key is wrong or revoked                  |
| "unexpected response ... compatible"  | the deployed API is older than the dashboard |

The Worker logs the route name, status, reason code and duration; invocation logs are off so that
request headers are not recorded.

## Rotation and rollback

- Rotate the operator key: create a new one, `secret put ANDERSEND_API_KEY`, revoke the old one.
- Lock the dashboard out at once: revoke the operator key, or delete the Access allow policy.
- Roll back code: `wrangler rollback` in `apps/dashboard`. Versions from before this change are a
  static bundle with no production key; they cannot reach the production API.

## Limitations

One administrative project; key inventory is read-only; no template creation or deletion; the
sending limits of the operator key apply to mail sent from the dashboard. Whoever controls the
owner's identity provider account controls the dashboard.
