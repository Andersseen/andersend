# Roadmap

Where Andersend is headed, in order. This is a direction, not a promise with dates — a
single-developer project moves items around freely. When a phase's scope changes, update this file
and, if the reasoning behind the change is non-obvious, add a note to `context.md` too. For "what's
true right now," see `STATE.md`; for "why we built it this way," see `context.md`.

Non-trivial items below should go through an OpenSpec change (`/opsx:propose`) rather than landing
directly — see `AGENTS.md`.

## Phase 0 — Foundation (done)

- `apps/api` (Hono on Cloudflare Workers): auth, projects, templates, emails, queue-driven send
  pipeline, event audit trail.
- `apps/dashboard` (Analog/Angular, zoneless): full CRUD UI over the API, no hardcoded data.
- `apps/web`: static marketing/landing page.
- Shared packages: `contracts`, `database`, `email-core`, `email-templates`, `sdk`.
- Local dev loop: `pnpm dev`, D1 migrations + seed, mock email provider with deterministic failure
  case.
- CI (`.github/workflows/ci.yml`): lint/typecheck/test/build on every PR; `apps/dashboard` and
  `apps/web` deploy to Cloudflare Workers on push to `main`.
- `main` branch protection via GitHub rulesets on both `andersseen/andersend` and
  `andersseen/imageryx` (PR required, 1 approval, stale-review dismissal, conversation resolution,
  required status check, no force-push/deletion, admins included, single emergency bypass actor).
- Agentic-development scaffolding: `AGENTS.md` as the single instructions source (`CLAUDE.md` now
  just points to it), OpenSpec (`openspec/`) for spec-driven changes, `ROADMAP.md`/`STATE.md` for
  direction and live status.

## Phase 1 — First real email

The API, queue reliability, sensitive data, SDK package, sending limits and dashboard sign-in are
built. What is missing is the owner's activation, in the order [`STATE.md`](STATE.md) lists. Then the
first consumer: FalcoTech's or the portfolio's contact form, keeping Resend as a fallback until
Andersend has proven itself, and an `apps/api` deploy job in CI.

## Phase 2a — Several projects in one dashboard

The dashboard's key sees one project, while the guide recommends one project per application. Needs a
design decision first; it must not widen what a sending key can do.

## Phase 2b — API key lifecycle

create/rotate/revoke endpoints and dashboard UI, on top of the authenticated boundary.

## Later

- Delivery/bounce webhooks so production emails move past `sent` (they would also let
  `delivery_unknown` emails resolve automatically).
- Application-level encryption of queued sensitive content (residual exposure documented in
  `security-sensitive-data/design.md`); optional automated full-record deletion; a Dead Letter Queue
  only if state-based recovery proves insufficient.
- Optional Cloudflare WAF rule for unauthenticated traffic on the API hostname (per-key limits exist).

## Explicitly not planned (revisit only if the project's scope changes)

Per `context.md` / README "Scope and limitations" — these are deliberate omissions for the
single-developer scope, not gaps to quietly fill in:

- Billing, subscriptions, plans
- Teams, organizations, multi-tenancy, public registration/invites
- Advanced analytics, drag-and-drop email builder

If any of these become real requirements, that's a scope change worth discussing before it becomes
a change proposal — it affects the schema assumptions documented in `context.md`.
