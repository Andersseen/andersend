# First consumer: rollout checklist

One consolidated, evidence-based list. A box is checked **only** when there is evidence in this
repository or a dated observation; everything owner-gated stays unchecked. Detailed procedures stay
in [`production-runbook.md`](production-runbook.md), [`sdk-release.md`](sdk-release.md) and
[`consumer-onboarding.md`](consumer-onboarding.md).

## Milestones (separate things)

| Milestone                 | State                                   | Evidence                                                                |
| ------------------------- | --------------------------------------- | ----------------------------------------------------------------------- |
| Engineering complete      | **yes** (this change, pending PR merge) | tests, packed-SDK integration run, docs                                 |
| SDK published             | **no**                                  | `npm view @andersseen/andersend` → 404 (2026-12-19)                     |
| API deployed (new code)   | **no**                                  | live `/health` 200 with **no** `readiness` block (2026-12-19 17:56 UTC) |
| Inbox delivery verified   | **no**                                  | no authorised smoke send has been made                                  |
| First consumer integrated | **prepared, not in the consumer repo**  | patch in `docs/portfolio-migration/`                                    |
| First consumer deployed   | **no**                                  |                                                                         |

## Checklist

### A. SDK

- [ ] **License decision** (currently `UNLICENSED`; blocks publication) — `docs/sdk-release.md`
- [x] Tarball verification: `pnpm --filter @andersseen/andersend check:dist` (runs in CI; `verify:package` + 6 isolated consumers)
- [ ] `npm-release` GitHub environment created; **first npm publication** of `0.1.0`
- [ ] npm **Trusted Publisher** configured; later releases via `release-sdk.yml`

### B. API

- [ ] D1 backup (`wrangler d1 export ... --remote`)
- [ ] Migrations **0007, 0008, 0009** applied remotely (additive; order 0007 → 0008 → 0009; report 0001–0006 as historical only)
- [ ] Secret `IDEMPOTENCY_FINGERPRINT_KEY` set (≥ 16 chars)
- [ ] **Approved sending limits**: review `SEND_LIMIT_*` in `env.production` (proposed 30/min, 20/h, 100/day, project 200/day) and any per-key override
- [ ] Production deployment (manual workflow or `pnpm deploy:api`); `/health` shows `readiness`
- [ ] Cron Trigger present (`* * * * *`) — the maintenance pass also purges old counters
- [ ] **Cloudflare Email Sending** enabled and `andersseen.dev` verified; **SPF, DKIM, DMARC** verified (observed 2026-12-18: SPF + DMARC `p=none` published; DKIM not discoverable externally)
- [ ] **Sender policy**: `ALLOWED_SENDERS` includes the consumer's `from`

### C. Consumer credentials and proof

- [ ] Project `portfolio` + **production sender-preset key** (`api-key:create --preset sender --remote`)
- [ ] Per-key allowance applied if different from the default
- [ ] **Authorised smoke test** (REAL email; owner approval): `pnpm email:smoke --allow-production-send` with the consumer's key
- [ ] **Independent inbox receipt confirmed** by the owner (not `202`, not `sent`)

### D. Portfolio

- [ ] Portfolio secrets configured (`ANDERSEND_API_KEY`, `ANDERSEND_API_URL`, `CONTACT_FROM`)
- [ ] Portfolio PR from the patch (after A and B/C), its own CI green, reviewed and merged by the owner
- [ ] Deployment with `CONTACT_EMAIL_PROVIDER=resend` first, then switched to `andersend`; acceptance test on the live form
- [ ] Rollback rehearsed (`CONTACT_EMAIL_PROVIDER=resend`)
- [ ] Separate approval: remove the Resend path

## Rollback summary

API: redeploy the previous Worker (`wrangler rollback --env production`); migration 0009 is additive
and ignored by old code (old code simply does not limit). Key: revoke (`revoked_at`). Limits: raise
with `SEND_LIMIT_*` / `api-key:limits`; there is deliberately no "disable" switch. Portfolio: flip
`CONTACT_EMAIL_PROVIDER`. Never send one logical message through both providers.
