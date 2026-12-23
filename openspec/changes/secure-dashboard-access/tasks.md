## 1. Boundary

- [x] 1.1 Worker config, Access verification, host and local-mode rules
- [x] 1.2 Allow-listed BFF with CSRF, bounds, timeouts and sanitized errors
- [x] 1.3 wrangler config and Vite development middleware

## 2. Dashboard

- [x] 2.1 Credential-free API adapter and session states
- [x] 2.2 API key inventory; remove local-only copy

## 3. Contracts and API

- [x] 3.1 Additive `sendLimits` on the key list

## 4. Verification

- [x] 4.1 Authentication, authorization and BFF tests
- [x] 4.2 Real-stack integration, browser tests, bundle secret scan, CI steps

## 5. Documentation

- [x] 5.1 Guide, runbook, deployment, state, roadmap, architecture

## Acceptance criteria

Fail-closed boundary; owners only; production key server-side only; scopes and sending limits
unchanged; inventory shows real data; sensitive mail inaccessible; local development works; tests
and CI pass; owner steps documented. Activating Access in production and verifying a live session
are separate owner-gated steps and are not claimed by this change.
