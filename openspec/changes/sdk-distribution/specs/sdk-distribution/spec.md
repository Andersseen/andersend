## ADDED Requirements

### Requirement: Independently installable package

The SDK SHALL be distributable as `@andersseen/andersend` containing compiled ESM JavaScript and
bundled declarations, with `zod` as its only dependency.

#### Scenario: Clean install outside the monorepo

- **WHEN** the packed tarball is installed into an empty project
- **THEN** `import { createAndersendClient } from "@andersseen/andersend"` works in Node ≥ 22 without a
  transpiler and TypeScript resolves the types under both `NodeNext` and `Bundler`

#### Scenario: No private references

- **WHEN** the tarball is inspected
- **THEN** it contains only `dist/index.js`, `dist/index.d.ts`, `package.json`, `README.md`,
  `CHANGELOG.md` (and `LICENSE` when present), no `workspace:`/`file:` specifier, no
  `@andersseen/contracts` reference, no `.env`/`.dev.vars`/source/tests

### Requirement: Packed artifact is what is tested and published

CI SHALL run consumer fixtures against the packed tarball (Node ESM, TS NodeNext, TS Bundler,
Cloudflare Worker, Analog-style route, structural adapter) and the release SHALL publish that same
tarball.

#### Scenario: Source-only package is rejected

- **WHEN** the manifest exports a `.ts` file or `dist/` is missing
- **THEN** `verify:package` fails

### Requirement: Owner-gated release

Publication SHALL occur only through a manually dispatched workflow from `main`, approved on the
`npm-release` environment, after the version matches the manifest, has a changelog section, has no
existing tag and is not already on npm. Merging this change SHALL NOT publish.

#### Scenario: Duplicate or mismatched version

- **WHEN** the dispatched version differs from the manifest, or already exists as a tag or on npm
- **THEN** the verify job fails before anything is published

### Requirement: No release without a license

`verify:package --release` SHALL fail while the license is `UNLICENSED` or `LICENSE` is absent.

#### Scenario: Release with the placeholder license

- **WHEN** `verify:package --release` runs while the license is `UNLICENSED`
- **THEN** it exits non-zero
