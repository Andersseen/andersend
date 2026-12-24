## Audit: what blocked independent installation

1. `private: true` and version `0.0.0`.
2. `exports` pointed at `./src/index.ts`; consumers would need a TS toolchain and the source.
3. Source uses extensionless relative imports (`./client`) → not loadable by Node ESM even if compiled
   with `tsc` under the repo's `Bundler` resolution.
4. `@andersseen/contracts` is `workspace:*`, private, source-only → unresolvable from npm.
5. Public declarations referenced contract types not exported by the SDK.
6. No build script; `turbo build` skipped the package.

## Decisions

**Public name `@andersseen/andersend`.** Verified 2026-12-19 against the registry: the name,
`@andersseen/sdk` and `andersend` all return 404 (free). The `@andersseen` scope exists and the
logged-in npm account has `read-write` on other `@andersseen/*` packages (via `npm access list`);
that is evidence, not proof, of publish rights to a new package. Product-specific, avoids the generic
`sdk`, and `sdk` stays free for later.

**Bundle contracts (option A), do not publish them (B).** Contracts are Zod schemas that are only
needed at runtime as the SDK's response validators; consumers never import them. Publishing a second
package would add a version-skew axis and a second release surface for no consumer benefit. The
schemas stay single-sourced: the SDK imports them from the workspace package and the bundler inlines
them; nothing is copied. Types are re-exported from the SDK entry.

**tsdown (rolldown).** Needed because the dts must also be bundled (inline contracts types) and
sources use extensionless imports. `dts.tsc.eager` is required: the default isolated-declarations
path fails on Zod-inferred types. Sourcemaps off (they would reference unpublished `src/`).

**ESM only.** No concrete CJS consumer; Node ≥ 22 can `require()` ESM; Workers/Analog/bundlers are
ESM. Revisit on a real need.

**Dev stays on source.** The source manifest keeps `exports → ./src/index.ts` and `private: true`;
the dashboard resolves the SDK through a tsconfig alias to source. `pnpm dev/typecheck/test/build`
never depend on a prebuilt `dist/`. The distribution is built only by `build` (turbo) and
`pack:artifact`.

**Generated published manifest.** `pnpm pack` would keep `devDependencies` (`workspace:*` → `0.0.0`)
in the tarball. `scripts/pack.mjs` writes an allow-listed manifest (exports → dist, `zod` only,
`sideEffects: false` — verified: the bundle has no top-level side effects beyond constant/schema
construction — `publishConfig` public+provenance) into `.package/`, runs `npm pack` there, and the
tarball is what gets tested **and** published (`npm publish <tarball>`), never a rebuilt one.

**Transport.** One shared path (`transport.ts`) for `send()` and resources: validated config
(`https` except localhost; no URL credentials; key without whitespace), `AbortController` timeout that
also rejects if an injected `fetch` ignores the signal, caller `signal`, bodies read under the same
bound, fixed error messages, `cause` dropped, server messages (resources only) capped at 200 chars,
control characters stripped, API key redacted. `Retry-After` parsed as seconds or HTTP-date; absent or
garbage → `undefined`. No retries: a timeout/network error is reported as "may have been processed;
retry with the same idempotencyKey". Resource errors keep the plain `AndersendApiError` class and
`name` for compatibility.

**Versioning.** Lightweight, not Changesets: one publishable package, so a hand-kept
`packages/sdk/CHANGELOG.md` + SemVer + a release workflow that refuses a version that is not the
manifest's, lacks a changelog section, has an existing tag, or is already on npm. Tags `sdk-vX.Y.Z`.
`0.x`: minors may break. Not `1.0.0` until the API has run in production with real consumers. SDK
`0.1.0` is unrelated to engineering "Minor 04".

**Release.** `workflow_dispatch` only, from `main`; `verify` job (no secrets) → `publish` job in
GitHub environment `npm-release` (required reviewer) with `id-token: write` → `tag` job. Trusted
Publishing needs npm CLI ≥ 11.5.1 and Node ≥ 22.14 (npm docs). Whether a package must exist before a
trusted publisher can be configured is not stated in the docs found; plan for a manual first publish.

**License.** MIT for the SDK package only (owner decision, 2026-12-24); the rest of the repository
has no license. `verify-package --release` refuses a tarball without a real license.

## Runtime compatibility matrix

| Target                       | Evidence                                                           |
| ---------------------------- | ------------------------------------------------------------------ |
| Node 22.24, 24.21            | all fixtures pass (local); CI matrix 22/24                         |
| Node 20.20.2                 | node-esm/NodeNext/adapter/Analog pass locally; not CI, not claimed |
| Cloudflare Workers (workerd) | esbuild `platform: neutral` bundle executed in Miniflare           |
| Analog/Nitro server route    | h3 handler fixture                                                 |
| TS Bundler / NodeNext        | `tsc` with `skipLibCheck: false` against the installed tarball     |
| Real Cloudflare deployment   | **not done** (no deploy in this change)                            |
