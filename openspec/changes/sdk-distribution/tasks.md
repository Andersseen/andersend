## 1. Audit and OpenSpec

- [x] 1.1 Sync main, branch `feat/sdk-distribution`, audit blockers
- [x] 1.2 Proposal, design, delta specs

## 2. SDK

- [x] 2.1 Rename to `@andersseen/andersend`; migrate dashboard/web references
- [x] 2.2 Shared transport (config validation, timeout, signal, Retry-After, sanitization)
- [x] 2.3 Widen `EmailSender`; export public types and constants
- [x] 2.4 Regression tests (`transport.test.ts`)

## 3. Distribution

- [x] 3.1 tsdown build (ESM + bundled dts, contracts inlined)
- [x] 3.2 `pack.mjs` generated manifest; `verify-package.mjs` gate
- [x] 3.3 Consumer fixtures + runner (Node, NodeNext, Bundler, Worker, Analog, adapter)

## 4. Automation and docs

- [x] 4.1 CI job `sdk-package` (Node 22/24); `release-sdk.yml`
- [x] 4.2 Package README/CHANGELOG, `docs/sdk-release.md`, project docs

## 5. Owner actions (not part of this change)

- [x] 5.1 Choose and add a license (MIT, 2026-12-24)
- [ ] 5.2 First publish and Trusted Publisher setup; create `npm-release` environment
- [ ] 5.3 Dispatch `release-sdk` (dry run, then real)
