# Context

Project decisions and assumptions recorded for future reference. See `ARCHITECTURE.md` for how
these decisions fit together and `README.md` / `docs/development.md` for how to run everything.

## Product framing

- Andersend is **personal-only** for now — one project (`Andersseen Personal`), one API key, one
  developer. No billing, subscriptions, teams, organizations, multi-tenancy, or public
  registration in this iteration. The schema (`project_id` on every table, the `api_keys` table)
  is deliberately shaped so these can be added later without a data migration, but none of the
  surrounding product surface (invites, plans, roles) exists yet.
- No advanced analytics, no drag-and-drop email builder. The dashboard is a developer tool, not a
  customer-facing product.
- A marketing landing page (`apps/web`) was added later, once the platform itself was in a state
  worth showing to other people — it explains what Andersend is and why it's scoped the way it is,
  but stays purely static (no auth, no calls to `apps/api`) since there is nothing to sell or sign
  up for.

## Monorepo and tooling

- pnpm workspaces + Turborepo, as already set up in this repository; the default `create-turbo`
  Next.js demo apps (`apps/web`, `apps/docs`) and the `packages/ui` React stub were removed to make
  room for the real structure. `apps/web` was later reintroduced as the real Analog landing page
  (see "Landing page" below) — same slot, unrelated content.
- Node.js 22+, TypeScript strict mode throughout.
- Package versions were resolved against the npm registry at build time rather than assumed from
  training data (see "Package compatibility notes" in `docs/development.md`) — in particular, Angular is
  pinned to `^21.2.0` (not the newer 22.x line) because Volt UI, Quartz Headless, Angular Movement,
  and Lumen Icons all declare `^21.x` peer ranges.

## Dashboard

- **Analog**, not a hand-rolled Vite+Angular setup — it's the framework named in the brief and
  gives file-based routing (`src/app/pages/**/*.page.ts`) for free.
- **Static** dashboard build (`analog({ ssr: false })`), not SSR: there's no server-rendering benefit
  for an owner-only tool. The only server code is the authentication boundary in `worker/`.
- **Zoneless** change detection (`provideZonelessChangeDetection()`), no `zone.js` in the app
  bundle — signals are the state model throughout (`signal`/`computed`/`effect`), consistent with
  "use signals for local and shared UI state." `zone.js` is still a _test-only_ devDependency
  because `@analogjs/vitest-angular`'s `TestBed` integration currently peer-depends on it; it is
  never imported by application code.
- **Volt UI is "copy-and-own,"** but is consumed here as a normal npm dependency
  (`@voltui/components`) rather than copied into the repo, since the published package already
  ships compiled Angular components plus a self-registering Tailwind `@source` directive
  (`themes/core.css`) — there was no need for a local adapter or copy step.
- The **API keys** and **Settings** dashboard pages call a couple of small API routes
  (`GET /v1/api-keys`, and an extra `provider` field on `GET /health`) that weren't explicitly
  listed in the brief's route list, added because "the dashboard must use the real local API, not
  hardcoded arrays" outweighed strictly limiting the route surface to the enumerated list. Both
  reuse existing repository functions and Zod schemas — no new persistence logic.

## Landing page

- **Analog too**, prerendered (`static: true`): the HTML already has the content and the scripts
  hydrate it. Pages serves `dist/analog/public`; no server is deployed.
- **No `@analogjs/router`**: it is a single page, so file-based routing would have nothing to route
  between. Anchor links do the navigation, and `main.server.ts` renders the page itself.
- **No `ApiClientService` and no `@andersseen/sdk` dependency** — the page is static marketing
  copy, not a data-driven view, so it never calls `apps/api`.
- Runs on port 4200 (Angular CLI's conventional default) specifically so it doesn't collide with
  the dashboard (5173) or the API (8787) when all three run together under `pnpm dev`.
- Uses Volt UI, Angular Movement and Lumen Icons only. It used to put a `quartz-headless` tooltip
  on each tech-stack badge; that was dropped in the landing refresh because hover tooltips on
  non-focusable chips hid the content from keyboard and touch users. The stack list now shows each
  item's role as visible text, so the page needs no Quartz orchestration at all.
- Anchor sections today: `#guarantees`, `#sdk`, `#limits`, `#status`. Its copy (failure modes,
  limits defaults, the 429 body, the merge timeline) mirrors `docs/consumer-onboarding.md`, the SDK
  README, `apps/api/src/lib/send-limits.ts` and `git log --merges`; update the page when those facts
  change.
- Visual identity is the page's own, not the dashboard's: a custom Volt palette declared with
  `voltCustomColor('andersend')` (tokens in `src/styles.css`), an always-dark `.scope-ink` band
  that re-themes Volt controls through Volt's `@theme inline` tokens, and self-hosted type
  (Instrument Serif, Geist, Geist Mono via `@fontsource`, no font CDN).
- The hero trace (`shared/send-trace.ts`) is state-driven, not an entrance animation: it reveals
  lines on a timer, pauses off-screen, in hidden tabs and on demand (WCAG 2.2.2), and shows the
  finished trace under `prefers-reduced-motion: reduce`. Entrances stay on Angular Movement.

## Deployment

- **`apps/dashboard` deploys as a Worker with static assets (`assets` in `wrangler.jsonc`);
  `apps/web` deploys to Cloudflare Pages (`pages_build_output_dir` in `wrangler.jsonc`)** — these
  used to be identical Workers-with-assets configs. Cloudflare's own docs now frame Pages as the
  legacy path (there's a dedicated "migrate from Pages" guide, and `wrangler pages deploy` itself
  prints "Workers are the recommended way to deploy all new projects"), and static-assets Workers
  get the same feature set as the API Worker already in this repo — that's still the reasoning for
  `apps/dashboard`. `apps/web` was switched to Pages anyway at explicit user request (simplicity
  preference for what is a single static marketing page with zero server logic) — noted here so a
  future "fix" doesn't quietly revert it back to Workers to match the dashboard.
- **`apps/dashboard` has a small Worker (`worker/`)** since `secure-dashboard-access`: it runs before
  every asset so that nothing is served without authentication.
- **Access JWT verified in the Worker** rather than trusting the edge: a second hostname, preview URL
  or over-broad policy must not be enough.
- **A dashboard-specific browser adapter, not the SDK**: the SDK requires an API key by design.
- **Volt UI, Angular Movement and `ng-primitives` move together**, at the versions the landing page
  uses: a second copy of `ng-primitives` leaves the toasts outside the providers they need.
- `not_found_handling: "single-page-application"` on the dashboard's Worker config — needed for deep
  links into Analog's file-based routes (`/emails/123`). `apps/web` has exactly one route (anchor
  links only, no deep links), so it has no SPA fallback: `public/404.html` makes Pages answer an unknown
  address with a real 404.
- **`deploy` is a Turborepo task** (`dependsOn: ["build"]`, `cache: false`) rather than a raw shell
  chain in the root scripts, so `pnpm deploy:dashboard` / `pnpm deploy:web` get turbo's build
  caching for free (skips the rebuild if `dist/client` is already current) instead of always
  rebuilding.
- **The per-app `deploy` script is deliberately just `wrangler deploy`** (`apps/dashboard`) or
  `wrangler pages deploy` (`apps/web`), not `vite build && wrangler ...` — `deploy` collides with
  pnpm's own built-in `pnpm deploy` subcommand (workspace package extraction, unrelated to
  Cloudflare), so anything invoking it needs to go through `turbo run deploy` or `pnpm run deploy`
  (explicit `run`) rather than bare `pnpm --filter <pkg> deploy`, which would hit pnpm's built-in
  instead of the script.
- **The Cloudflare Pages project (`andersend-web`) is a one-time manual prerequisite** —
  `wrangler pages deploy` fails with "The Pages project does not exist" if it hasn't been created
  first (`wrangler pages project create andersend-web --production-branch=main`). Unlike Workers,
  `wrangler deploy` does not auto-create Pages projects on first deploy. Already done for this repo;
  only relevant again if the project is ever deleted.
- **CI deploys `apps/dashboard` and `apps/web` as two independent jobs** (`deploy-dashboard`,
  `deploy-web` in `.github/workflows/ci.yml`), both gated on `needs: build` and
  `github.ref == 'refs/heads/main'` (never on PRs), using
  [`cloudflare/wrangler-action@v4`](https://github.com/cloudflare/wrangler-action). Kept as two
  jobs instead of one combined job so either app can fail/redeploy independently and so the Actions
  UI shows per-app status. Requires a `CLOUDFLARE_API_TOKEN` repo secret with **both** "Edit
  Cloudflare Workers" (dashboard) and "Cloudflare Pages: Edit" (web) permissions, plus
  `CLOUDFLARE_ACCOUNT_ID` — see `docs/deployment.md`.
- **`apps/api` is deployed manually, not from CI** — it has a `production` Wrangler environment
  (`env.production`, so local dev/tests keep the top-level `local`/`mock` vars untouched) and
  `pnpm deploy:api`, but it needs a provisioned D1 database, queue and onboarded sending domain
  first (`docs/deployment.md` "Production deployment (API)"). A CI job comes once a manual deploy has worked;
  until then it would just fail. Wrangler environments don't inherit bindings, which is why every
  binding is repeated under `env.production`.

## API

- **Production never falls back to mock.** Provider/sender configuration is validated by one pure
  function (`apps/api/src/lib/config.ts`); invalid config yields 503 on `/health` and
  `POST /v1/emails`, and `failed`/`provider_misconfigured` in the consumer. Unknown `ENVIRONMENT`
  values count as production. `sent` means provider acceptance only; `delivered` needs independent
  confirmation (not built). `/health` reports configuration, never deliverability.

- One Cloudflare Worker (`apps/api`) exports both `fetch` and `queue` — this is what the brief
  calls "one Worker handles HTTP and queue events initially."
- Cloudflare's Email Service moved to a simpler JSON `env.EMAIL.send({...})` API sometime after
  most training data was captured; `CloudflareEmailProvider` uses that current API, not the legacy
  MIME/`mimetext` construction path, which is why `mimetext` is not a dependency anywhere in this
  repo.
- `@cloudflare/vitest-pool-workers@0.19.0` (current npm `latest`) ships a different API
  (`cloudflareTest()` Vitest plugin, `cloudflare:workers`/`cloudflare:test` imports) than older
  `defineWorkersConfig`-based examples online — the test setup here matches the currently-published
  package, verified against Cloudflare's own fixture repository rather than assumed.
- Local Cloudflare Queues are simulated by Miniflare (bundled with Wrangler 4) with no extra setup,
  so the "documented local fallback" the brief allows for was not needed — queue processing logic
  still lives in `packages/email-core` (not duplicated) so it would be trivial to add one later if
  a future Wrangler version ever required it.

## Email sending

- **Mock provider by default** everywhere local (`EMAIL_PROVIDER=mock`): resolves synchronously,
  never contacts anything external, and deterministically fails when `fail@example.com` appears in
  `to`/`cc`/`bcc` — this is what both the seed data and the test suites use to exercise the failed
  path.
- **Cloudflare provider is production-only** — selected by `EMAIL_PROVIDER=cloudflare` in
  `env.production`; locally it stays `mock`, since using it needs a real account and an onboarded
  sending domain.
- Template interpolation is a small, deliberately unsophisticated `{{variableName}}` regex
  substitution (`packages/email-core/src/template-renderer.ts`) with per-variable HTML escaping —
  not a general-purpose template engine, by design ("do not introduce an unrestricted template
  execution engine").

## Queue reliability (`queue-reliability`)

- **No exactly-once claim.** Cloudflare Email Service documents no idempotency, no deduplication and
  no error code that guarantees "not accepted", so the guarantee is at-least-once publication and at
  most one provider call per ownership claim. Anything uncertain is `delivery_unknown`: honest, and
  an operator resolves it. Auto-retrying "probably failed" sends was rejected because a duplicate
  verification email is worse than a delayed one.
- **A spent daily quota is a wait, not a failure** (owner decision, 2026-12-24): every hour, up to 48
  hours, never past the deadline. It is a separate class from `retryable` because minutes of backoff
  cannot help, and it gives back the claim and the attempt so waiting uses up no budget.
- **D1 outbox, not a distributed transaction.** A D1 `batch()` is atomic; a Queue send is not part
  of it. The outbox row is the durable intent; duplicate publication is expected and neutralised by
  the claim. Rejected: Durable Objects / Redis / a separate service (scope), queue-first publish
  (job for an email that never committed), a DLQ (state-based recovery already covers dropped
  messages, and it would be a new production resource).
- **Public `delivery_unknown` status** instead of hiding it in `processing`/`failed`, because both
  would misreport. Token, lease and counters stay in private columns.
- **HMAC fingerprints, not plain hashes**, for idempotency payload comparison: stored bodies are
  already readable in D1, but a stored unkeyed hash of a 6-digit code would be trivially reversible
  and the point of the fingerprint is to avoid adding that. Template _content_ is deliberately not
  part of equivalence so retries survive template edits.
- **Recovery CLI over an admin endpoint**: no new attack surface; authorization is Cloudflare
  credentials for the database, like `api-key:create`.

## Authentication

- **Database-backed keys** (`api_keys`: prefix + SHA-256 hash) authenticate `/v1/*`. Format
  `and_<id8>_<secret>`, prefix = up to the second `_`, chosen so the existing seeded dev key
  `and_dev_local` (prefix `and_dev_`) is a valid instance and one lookup path covers both. Unsalted
  SHA-256 is deliberate: keys carry 256 random bits, so slow/salted hashing buys nothing. A unique
  index on `prefix` (migration 0006) makes a collision fail the mint instead of producing a dead key.
- **The `ANDERSEND_API_KEY` env key still works, but only outside production** — it keeps local
  setups without a seeded database usable. Production ignores it and also refuses the `and_dev_`
  prefix, so an accidentally seeded remote database isn't an open door.
- **Keys are minted by a CLI script, not an HTTP endpoint** — the first production key can't be
  created over an API that needs a key, and create/rotate/revoke endpoints + dashboard UI are the
  rest of ROADMAP Phase 2. Revocation is `pnpm api-key:revoke`.
- **The dashboard reaches production only through its authenticated Worker**, with the operator key
  as a Worker secret. Activating it is owner-gated (`docs/dashboard-access.md`). It holds
  one operator key per project instead of one key for all of them: the API needs no cross-project
  permission, and a leaked key opens one project. The cost is adding each new project by hand.

## Security & sensitive data (`security-sensitive-data`)

- **Flat scopes, three presets, not RBAC**: the consumers are two server-side callers; a flat list
  is enough and enterprise IAM is a non-goal. Default is `sender` so a leaked consumer key can only
  send, never read mail bodies or enumerate keys. Existing keys were migrated to `sender` rather than
  admin; the owner re-scopes explicitly (`api-key:scopes`).
- **Sensitive content is never readable through the API** (not only hidden in the dashboard), and
  erased in the settling transaction. The residual exposure is queued plaintext until delivery
  settles; application-level encryption was deferred (needs key management infra).
- **`delivery_unknown` + sensitive is erased and not resendable**: re-sending an old auth code after
  an ambiguous outcome would be worse than asking the user to request a new one.
- **Retention ships in `report` mode in production** so the owner sees counts before any deletion;
  record deletion stays manual.
- **The browser bundle never carries a key**, in any mode. Only Analog's own env prefix is exposed,
  because Analog inlines the whole `import.meta.env` object.

## SDK distribution decisions

- **Contracts are bundled into the SDK, not published.** They are only the SDK's response validators;
  a second package would add version skew for no consumer benefit. Zod stays the single source.
- **The source manifest is `private` with `exports → src`; the published manifest is generated.** Dev
  never needs a build, and `pnpm publish` of the source directory is impossible by design.
- **ESM only, no retries, no CommonJS**: a timeout does not prove the API rejected the send, so the
  SDK reports it and leaves retry to the caller with the same idempotency key.
- **`0.1.0` is the SDK's first npm version, unrelated to engineering "Minor 04".** It is MIT
  (owner decision, 2026-12-24), like the rest of the repository since 2026-12-30.

## First-consumer decisions (`first-consumer-readiness`)

- **Sending limits live in D1, not in Cloudflare's rate-limit binding.** That binding is approximate
  and per location (documented), with only 10 s/60 s periods; the requirement was a strict daily
  allowance that parallel requests cannot bypass. Since acceptance is already one D1 transaction, a
  CHECK-guarded counter in the same batch is the simplest strict design.
- **Two layers**: request-level (all authenticated sends, replays included, because they cost
  resources) and accepted-email (new logical emails only, atomic with acceptance). A replay of an
  accepted email must keep working after the allowance is exhausted.
- **Fail closed, no off switch.** Missing/invalid config falls back to finite defaults; an unavailable
  limiter returns 503. Raising a limit is an explicit owner action.
- **Unauthenticated floods are not counted here.** Counting by presented key/IP needs trusted
  identity and unbounded cardinality; use a Cloudflare WAF rule if wanted.
- **The first consumer's migration ships as a patch, not a PR**, because the SDK was not on npm then and a
  consumer must never depend on an unpublished package or a local tarball.
- **A consumer's provider switch is explicit and never a fallback**: an Andersend timeout may already
  be accepted, so falling back to Resend could send the message twice.
- **ForgeCMS keeps its own `EmailSender` port**; Andersend is an adapter in the host, never a core
  dependency.

## What's next (not built)

Billing, teams/organizations, multi-tenancy, and API key create/rotate/revoke
over HTTP are out of scope for this iteration — see README.md's "Scope and limitations".
