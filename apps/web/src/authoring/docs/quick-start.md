---
title: Quick start
description: Run Andersend on your computer, send an email you can see, and learn what production needs.
group: Start
order: 1
---

Andersend is a small email API that runs on your own Cloudflare account. You can try all of it on your computer first: no account, no real email.

## Run it

You need Node.js 22 or newer and pnpm (`corepack enable`).

```sh
git clone https://github.com/Andersseen/andersend.git
cd andersend
cp apps/api/.dev.vars.example apps/api/.dev.vars
pnpm setup:local
pnpm dev
```

The API answers at `http://localhost:8787` and the dashboard opens at `http://localhost:5173`, with a week of sample emails.

## Send an email

In another terminal:

```sh
curl http://localhost:8787/v1/emails \
  -H "Authorization: Bearer and_dev_local" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: my-first-email" \
  -d '{"from":"hello@example.com","to":["user@example.com"],"subject":"Hello","text":"It works."}'
```

The answer is `202` with an `id` and `"status": "queued"`. Open the dashboard and you will see the email move to its final status. Run the same command again: the answer has the same `id`, and nothing is sent twice.

To see a failure, send to `fail@example.com`.

> [!NOTE]
> On your computer a mock provider pretends to deliver. Nothing leaves your machine, and `and_dev_local` works only there.

## Send from your application

::source{file="src/docs-snippets/send.ts" region="send" title="welcome.server.ts"}

The package is `@andersseen/andersend`. Its options, errors and retries are in the [SDK guide](/docs/sdk). For any other language, use the [HTTP API](/docs/api).

## Going to production

1. **Deploy your copy** to Cloudflare, with a D1 database and a queue. The [production runbook](https://github.com/Andersseen/andersend/blob/main/docs/production-runbook.md) has every command.
2. **Verify your domain** in Cloudflare Email Sending. It adds the SPF and DKIM records. Add a DMARC record yourself.
3. **Create one key per application**, with the `sender` preset. It can send and ask for a status, and read nothing else. [Consumer onboarding](https://github.com/Andersseen/andersend/blob/main/docs/consumer-onboarding.md) explains keys and limits.

The public API at `api.mail.andersseen.dev` belongs to Andersend's author and has no sign-up.
