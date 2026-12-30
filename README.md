<div align="center">

<img src="./.github/assets/banner.svg" alt="Andersend — transactional email that fails safely. Cloudflare Workers, D1, Queues and a typed TypeScript SDK." width="100%" />

<br />

**A transactional email API on Cloudflare Workers, with a typed TypeScript SDK. Built and run by one developer for their own applications.**

<br />

[![CI](https://img.shields.io/github/actions/workflow/status/Andersseen/andersend/ci.yml?branch=main&label=CI&style=flat-square&logo=githubactions&logoColor=white)](https://github.com/Andersseen/andersend/actions/workflows/ci.yml)
[![SDK](https://img.shields.io/badge/%40andersseen%2Fandersend-0.1.0%20unpublished-6366F1?style=flat-square&logo=npm&logoColor=white)](packages/sdk)
[![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers%20%C2%B7%20D1%20%C2%B7%20Queues-F38020?style=flat-square&logo=cloudflare&logoColor=white)](https://developers.cloudflare.com/workers/)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Node](https://img.shields.io/badge/Node-%E2%89%A5%2022-5FA04E?style=flat-square&logo=nodedotjs&logoColor=white)](https://nodejs.org/)

**[Website](https://andersend.andersseen.dev)** · **[Documentation](https://andersend.andersseen.dev/docs)** · **[SDK reference](packages/sdk/README.md)** · **[API reference](docs/api-guide.md)** · **[Consumer onboarding](docs/consumer-onboarding.md)** · **[Architecture](ARCHITECTURE.md)** · **[Status](STATE.md)** · **[Roadmap](ROADMAP.md)**

</div>

---

> [!NOTE]
> **Status.** The API, the SDK and the dashboard are built and tested in CI.
>
> - `@andersseen/andersend` 0.1.0 is **not on npm yet**; install it from a packed tarball.
> - The production API sends real email: one message reached a Gmail inbox with SPF, DKIM and DMARC
>   passing on 2026-12-24. The API is deployed by hand, so it can be behind `main`.
> - The dashboard is closed until the owner configures Cloudflare Access ([guide](docs/dashboard-access.md)).
>
> What is deployed, merged and pending is tracked in [STATE.md](STATE.md).

## What is Andersend?

Andersend is a small, Resend-style platform for sending transactional email (sign-in codes,
verification links, contact-form notifications) from my own applications. An application calls one
HTTP endpoint, or the SDK, with a server-side key. Andersend accepts the message durably, queues it
and hands it to Cloudflare Email Service. Every state change is recorded for the dashboard.

It is deliberately **personal**: one owner and a handful of consumer applications. There are no
customers, billing, teams or public sign-up ([why](context.md)). Anyone may run their own copy. Inside that scope it is built to
handle the failures a real sender meets: retried requests, lost queue messages, leaked keys and
ambiguous provider answers.

## Highlights

| Guarantee                     | What it means                                                                                                                                                                         |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Idempotent sends**          | Reusing an `Idempotency-Key` returns the email already accepted, even for concurrent retries. The same key with a different payload is a `409`.                                       |
| **Transactional outbox**      | The email, its first event and a dispatch row are written in one D1 batch before anything is queued. A cron dispatcher drains the outbox and reconciles expired claims.               |
| **At most one provider call** | The consumer takes an atomic, leased claim before sending. An ambiguous outcome becomes `delivery_unknown` for an operator and is never resent automatically.                         |
| **Least-privilege keys**      | Every `/v1` route requires a scope. The `sender` preset can only submit mail and read a sanitized status. Keys are stored as a prefix plus a SHA-256 hash.                            |
| **Sensitive messages**        | `sensitive: true` bounds the lifetime, keeps the content out of every read endpoint and erases it in the same transaction that settles delivery.                                      |
| **Strict sending limits**     | Per-key and per-project allowances are consumed atomically with acceptance. You get `429` with `Retry-After` when over the limit, and `503`, never "unlimited", if the counters fail. |
| **Typed end to end**          | One set of Zod contracts validates every request and response in the API, the dashboard and the SDK.                                                                                  |

## Quick start (SDK)

```ts
import { createAndersendClient } from "@andersseen/andersend";

const andersend = createAndersendClient({
  apiKey: process.env.ANDERSEND_API_KEY!, // server-side `sender` key, never in a browser bundle
  defaultFrom: "Acme <no-reply@example.com>",
});

const { id } = await andersend.send({
  to: "user@example.com",
  subject: "Welcome to Acme",
  text: "Thanks for signing up.",
  idempotencyKey: `welcome:${userId}`, // one key per logical message, reused on every retry
});
// `id` means "durably accepted and queued" (HTTP 202), not "delivered".
```

The SDK runs on Node.js 22+, Cloudflare Workers and Analog server routes. Its options, typed errors,
retry pattern and runtime matrix are documented in the [SDK guide](https://andersend.andersseen.dev/docs/sdk). To call
the HTTP API directly, or to use the SDK from a Worker, see the [API guide](https://andersend.andersseen.dev/docs/api).

## How it works

```mermaid
flowchart LR
  App[Consumer app] -->|POST /v1/emails| API[Hono API Worker]
  Owner -->|Cloudflare Access| Dashboard[Dashboard Worker]
  Dashboard -->|server-side key| API
  API -->|email + event + outbox + allowance, one batch| D1[(Cloudflare D1)]
  API --> Queue[Cloudflare Queue]
  Cron[Cron dispatcher] -->|drain outbox, reconcile claims| Queue
  Queue --> Consumer[Queue consumer]
  Consumer -->|atomic claim, one provider call| Provider[Cloudflare Email Service]
  Consumer --> D1
```

One Worker script exports `fetch`, `queue` and `scheduled`. The request and queue flows, the email
status lifecycle and the data model are covered in [ARCHITECTURE.md](ARCHITECTURE.md).

## Repository layout

| Path                                                   | What it is                                                                   |
| ------------------------------------------------------ | ---------------------------------------------------------------------------- |
| [`apps/api`](apps/api)                                 | Hono Cloudflare Worker: HTTP API, queue consumer and cron dispatcher         |
| [`apps/dashboard`](apps/dashboard)                     | Owner-only dashboard (Angular 21) and its authenticated backend Worker       |
| [`apps/web`](apps/web)                                 | Analog landing page, deployed to Cloudflare Pages                            |
| [`packages/contracts`](packages/contracts)             | Zod schemas and types: the single source of truth for every API shape        |
| [`packages/database`](packages/database)               | D1 migrations, repositories, mappers and seed data                           |
| [`packages/email-core`](packages/email-core)           | Provider interface, template rendering, status lifecycle, processing service |
| [`packages/email-templates`](packages/email-templates) | Built-in templates: welcome, email verification, project notification        |
| [`packages/sdk`](packages/sdk)                         | `@andersseen/andersend`, the only publishable package                        |
| `packages/typescript-config`, `packages/eslint-config` | Shared tsconfig bases and ESLint flat configs                                |
| `packages/brand`                                       | Palette and heading font shared by the landing page and the dashboard        |
| [`e2e`](e2e)                                           | Playwright browser tests                                                     |

## Local development

Requirements: Node.js 22+ and pnpm 9 through Corepack (`corepack enable`).

```bash
git clone https://github.com/Andersseen/andersend.git
cd andersend
cp apps/api/.dev.vars.example apps/api/.dev.vars
pnpm setup:local   # install, apply D1 migrations, seed a week of sample emails
pnpm dev           # API :8787 · dashboard :5173 · landing page :4200
```

Everything runs locally under Wrangler with a mock email provider, so no Cloudflare account is
needed. Sending to `fail@example.com` exercises the failure path.

| Command                                              | What it does                                              |
| ---------------------------------------------------- | --------------------------------------------------------- |
| `pnpm dev` / `dev:api` / `dev:dashboard` / `dev:web` | Run everything, or one app                                |
| `pnpm build`                                         | Production build of every app and package                 |
| `pnpm format:check` · `lint` · `typecheck` · `test`  | The quality gates CI runs on every pull request           |
| `pnpm test:e2e`                                      | Browser tests (run `pnpm build` first)                    |
| `pnpm --filter @andersseen/api test:integration`     | Packed SDK tarball against a real local API, D1 and queue |
| `pnpm db:seed:local`                                 | Wipe and reseed local data                                |
| `pnpm api-key:create --name <consumer>`              | Mint an API key (printed once)                            |

The full command list is in [AGENTS.md](AGENTS.md#commands). Environment variables, the database,
the test suites and package compatibility notes are in the
[development guide](docs/development.md).

## Documentation

| Document                                           | Read it for                                                              |
| -------------------------------------------------- | ------------------------------------------------------------------------ |
| [SDK reference](packages/sdk/README.md)            | Installing and using `@andersseen/andersend`                             |
| [API reference](docs/api-guide.md)                 | Delivery semantics, idempotency, raw HTTP, sender domains                |
| [Consumer onboarding](docs/consumer-onboarding.md) | Adding an application: project, sender key, limits, verification         |
| [Architecture](ARCHITECTURE.md)                    | Request and queue flows, status lifecycle, data model                    |
| [Development guide](docs/development.md)           | Local setup, environment variables, database, tests                      |
| [Dashboard access](docs/dashboard-access.md)       | Owner authentication and how to activate the dashboard                   |
| [Deployment](docs/deployment.md)                   | How the dashboard, landing page and API reach Cloudflare                 |
| [Production runbook](docs/production-runbook.md)   | Activation, smoke test, diagnosis, recovery and rollback                 |
| [SDK release](docs/sdk-release.md)                 | Packaging and the owner-gated npm release                                |
| [context.md](context.md)                           | Why things are built this way, including what is out of scope on purpose |
| [STATE.md](STATE.md) · [ROADMAP.md](ROADMAP.md)    | What is true today, and where it is going                                |

## Scope and limitations

Out of scope by design: billing, plans, teams, multi-tenancy and public sign-up.

Not available yet:

- Delivery or bounce webhooks: production emails stop at `sent`, meaning accepted by Cloudflare.
- Key management over HTTP. Keys are created, re-scoped and revoked with owner tooling.
- Exactly-once delivery. The provider offers no idempotency, so Andersend guarantees at most one
  provider call per claim.
- Limits for unauthenticated traffic. Sending limits use fixed windows, so up to twice a limit can
  pass across a window boundary.

The reasoning behind each omission is in [context.md](context.md).

## Security

API keys are server-side secrets: never put one in a browser bundle, in git or in plain Worker
`vars`. Use one `sender` key per consumer application and environment. Never log message bodies,
recipients or keys. The rules the codebase enforces are listed under "Security conventions" in
[AGENTS.md](AGENTS.md#security-conventions).

## Contributing

This is a personal project, but changes follow a written process. [AGENTS.md](AGENTS.md) is the
single source of truth for commands, architecture and conventions, for people and AI coding agents
alike. Non-trivial changes go through [OpenSpec](openspec) (`/opsx:propose` → `/opsx:apply` →
`/opsx:archive`). Every pull request must pass `format:check`, `lint`, `typecheck`, `test` and
`build`.

## License

[MIT](LICENSE), for the whole repository, including the SDK package. You can run it on your own
Cloudflare account; it comes without support or guarantees.
