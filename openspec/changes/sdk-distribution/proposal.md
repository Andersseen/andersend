## Why

The SDK is the only part of Andersend meant to be used from other repositories (portfolio, Estética
PM, ForgeCMS, Workers, Analog server routes), but today it cannot be installed outside the monorepo:
`@andersseen/sdk` is `private`, at `0.0.0`, exports raw `.ts` from `src/`, has no build, imports
extensionless relative paths that Node cannot resolve, and depends on `@andersseen/contracts`, which
is also private and source-only. Publishing it as-is would ship an uninstallable package. The
transport also has gaps that matter once strangers run it: a missing `Retry-After` became `0`, no
timeout/cancellation, no `baseUrl` validation, raw server messages and raw `fetch`/`ZodError`
failures escaping from resource calls.

## What Changes

- Public package **`@andersseen/andersend`**, first version **`0.1.0`** (renamed from the private
  `@andersseen/sdk`; internal imports migrated). Not published by this change.
- ESM-only build with `tsdown`: `dist/index.js` + one bundled `dist/index.d.ts`; `@andersseen/contracts`
  is inlined, `zod` is the only runtime dependency.
- Published manifest is **generated** (`scripts/pack.mjs`) from an allow-list; the source manifest
  stays `private` so it can never be published by accident.
- Tarball gate (`verify-package.mjs`) and isolated consumer tests (`run-consumer-tests.mjs`) install the
  packed artifact into temp projects: Node ESM, TS NodeNext, TS Bundler, Worker (Miniflare/workerd),
  Analog-style route, structural ForgeCMS-style adapter.
- Transport hardening: validated config, `timeoutMs`, per-call `signal`, `Retry-After` fix, sanitized
  server messages, wrapped network/response errors, `AndersendConfigError`.
- `EmailSender` carries optional `sensitive`, `expiresInSeconds`, `idempotencyKey`, `from`, `replyTo`.
- Public re-exports of every contract type a consumer needs.
- CI job `sdk-package` (Node 22 + 24); owner-gated `release-sdk.yml` (OIDC Trusted Publishing).
- Docs: package README/CHANGELOG, `docs/sdk-release.md`, project docs.

## Capabilities

### New Capabilities

- `sdk-distribution`: how the SDK is built, packed, verified, versioned and released.

### Modified Capabilities

- `sdk-send` (from `sdk-send-api`): timeouts/cancellation, config validation, widened `EmailSender`.

## Non-goals

Publishing to npm, creating a tag/release, changing the API/contracts/database, CommonJS output,
auto-retries, wiring the real portfolio/Estética PM/ForgeCMS repos, key lifecycle management,
webhooks, billing, multi-tenancy, framework upgrades, a monorepo-wide release tool (Changesets).

## Impact

`packages/sdk` (build, scripts, consumer tests, transport, docs), `apps/dashboard` imports and
tsconfig alias (rename only), `.github/workflows/{ci,release-sdk}.yml`, root docs, lockfile.
