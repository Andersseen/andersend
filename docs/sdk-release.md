# Releasing `@andersseen/andersend`

Nothing here has been run for real: **the package is not published.** Merging to `main` never
publishes; only a manual dispatch of `.github/workflows/release-sdk.yml`, approved by the owner, does.

## Local check (always)

```bash
pnpm sdk:check     # build → pack → verify tarball → install it into 6 isolated consumers
```

Outputs `packages/sdk/artifacts/andersseen-andersend-<version>.tgz`. The same tarball is tested in CI
and is what the release publishes.

## One-time owner actions

1. **License.** Done: MIT, for the SDK package only (`packages/sdk/LICENSE`). `verify:package --release`
   refuses a tarball without it.
2. **GitHub environment** `npm-release` with the owner as required reviewer; restrict to `main`.
3. **First publish.** Trusted Publishing is configured per package on npmjs.com (Settings → Trusted
   Publisher: repo `Andersseen/andersend`, workflow `release-sdk.yml`, environment `npm-release`). The
   docs found do not say whether a package must already exist, so assume a manual first publish:
   Set the date of `## [0.1.0]` in the changelog to the day you publish, then `pnpm sdk:check`,
   `npm login` (with 2FA) and `npm publish packages/sdk/artifacts/*.tgz --access public`. That first
   release has no provenance. Then configure the trusted publisher and use the workflow from `0.1.1`.
   Verified 2026-12-19: the name `@andersseen/andersend` is unclaimed and the logged-in npm account has
   `read-write` on other `@andersseen/*` packages.
4. Requirements of OIDC publishing (npm docs): npm CLI ≥ 11.5.1, Node ≥ 22.14, GitHub-hosted runner,
   `id-token: write`, workflow file name matching exactly. No `NPM_TOKEN` is used or needed.

## Each release

1. Bump `version` in `packages/sdk/package.json`; move `[Unreleased]` notes under `## [x.y.z] - date` in
   `packages/sdk/CHANGELOG.md`. SemVer; while `0.x`, breaking changes bump the minor.
2. PR, CI green (`sdk-package` on Node 22 and 24), merge.
3. Actions → **Release SDK** → version `x.y.z`, `dry_run: true`. Read the log; then run again with
   `dry_run: false` and approve the `npm-release` environment.
4. The workflow publishes the verified tarball with provenance and pushes tag `sdk-vX.Y.Z`. Create the
   GitHub release notes from the changelog section.

The workflow refuses: a version that differs from the manifest, no changelog section, an existing tag,
a version already on npm, or a non-`main` ref.

## Compatibility rules

Public API = everything exported from the entry point (functions, classes and their documented fields,
types, constants, the `EmailSender` shape). Additive changes are minor/patch. Removing or retyping any of
them, tightening validation that rejects previously accepted input, or raising `engines` is breaking
(minor in `0.x`, major after). Anything under `dist/` besides the entry is private.
