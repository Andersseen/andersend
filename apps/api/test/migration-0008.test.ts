import { parseStoredScopes } from "@andersseen/contracts";
import { findIdempotentEmail, getEmailContentById } from "@andersseen/database";
import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { DatabaseApiKeyAuthProvider } from "../src/lib/auth-provider";
import { selectScopes } from "../scripts/lib/api-key-scopes";
import { withBindings } from "./helpers";

const BEFORE = "0008_security_sensitive_data.sql";
const first = (sql: string, ...p: unknown[]) =>
  env.LEGACY_DB.prepare(sql)
    .bind(...p)
    .first<Record<string, unknown>>();
const t = "2026-01-01T00:00:00.000Z";

describe("migration 0008 on a database created by 0001-0007", () => {
  it("upgrades in place: least-privilege keys, preserved emails, legacy content retention, indexes", async () => {
    const all = env.TEST_MIGRATIONS;
    expect(all.map((m) => m.name)).toContain(BEFORE);
    const old = all.filter((m) => m.name < BEFORE);
    expect(old).toHaveLength(7);
    await applyD1Migrations(env.LEGACY_DB, old);

    const key = (id: string, prefix: string, revoked: string | null) =>
      env.LEGACY_DB.prepare(
        "INSERT INTO api_keys (id, project_id, name, prefix, key_hash, created_at, revoked_at) VALUES (?1,'p1',?1,?2,'h',?3,?4)",
      ).bind(id, prefix, t, revoked);
    await env.LEGACY_DB.batch([
      env.LEGACY_DB.prepare(
        "INSERT INTO projects (id, name, slug, created_at, updated_at) VALUES ('p1','P','p',?1,?1)",
      ).bind(t),
      key("consumer", "and_cons1_", null), // an existing production consumer
      key("owner", "and_own001_", null), // an owner/operator key: NOT silently kept admin
      key("revoked", "and_rev001_", t),
      key("dev", "and_dev_", null),
      env.LEGACY_DB.prepare(
        "INSERT INTO emails (id, project_id, idempotency_key, request_fingerprint, from_address, to_addresses, subject, variables, html, text, status, queued_at, created_at, updated_at, claim_count, send_attempts) VALUES ('e_sent','p1','k1',?1,'a@x.dev','[\"b@x.dev\"]','Old subject','{\"code\":\"1\"}','<p>old body</p>','old body','sent',?2,?2,?2,1,1)",
      ).bind("a".repeat(64), t),
      env.LEGACY_DB.prepare(
        "INSERT INTO emails (id, project_id, from_address, to_addresses, subject, html, status, queued_at, created_at, updated_at) VALUES ('e_queued','p1','a@x.dev','[\"b@x.dev\"]','q','<p>q</p>','queued',?1,?1,?1)",
      ).bind(t),
      env.LEGACY_DB.prepare(
        "INSERT INTO email_events (id, email_id, type, created_at) VALUES ('evt1','e_sent','sent',?1)",
      ).bind(t),
      env.LEGACY_DB.prepare(
        "INSERT INTO email_dispatches (id, email_id, project_id, status, reason, available_at, created_at) VALUES ('d1','e_queued','p1','pending','accepted',?1,?1)",
      ).bind(t),
    ]);

    await applyD1Migrations(env.LEGACY_DB, all);

    // API keys: nobody is silently administrative; revoked stays revoked; dev keeps local access.
    const scopes = async (id: string) =>
      parseStoredScopes(
        (await first("SELECT scopes FROM api_keys WHERE id=?1", id))?.scopes as string,
      );
    expect(await scopes("consumer")).toEqual(["emails:send", "emails:status"]);
    expect(await scopes("owner")).toEqual(["emails:send", "emails:status"]);
    expect(await scopes("revoked")).toEqual(["emails:send", "emails:status"]);
    expect(await scopes("dev")).toContain("emails:content");
    expect(await scopes("dev")).toContain("dev:reset");
    expect((await first("SELECT revoked_at AS r FROM api_keys WHERE id='revoked'"))?.r).toBe(t);
    expect((await first("SELECT COUNT(*) AS n FROM api_keys WHERE scopes IS NULL"))?.n).toBe(0);

    // Emails: preserved, defaults applied, legacy content still present (retention will age it out).
    expect(
      await first(
        "SELECT sensitive, expires_at, content_state, content_purged_at, recipients_purged_at, html, subject FROM emails WHERE id='e_sent'",
      ),
    ).toEqual({
      sensitive: 0,
      expires_at: null,
      content_state: "stored",
      content_purged_at: null,
      recipients_purged_at: null,
      html: "<p>old body</p>",
      subject: "Old subject",
    });
    // Idempotency fingerprints and queue state survive untouched.
    expect((await findIdempotentEmail(env.LEGACY_DB, "p1", "k1"))?.fingerprint).toBe(
      "a".repeat(64),
    );
    expect(
      (await first("SELECT COUNT(*) AS n FROM email_dispatches WHERE status='pending'"))?.n,
    ).toBe(1);
    expect((await first("SELECT COUNT(*) AS n FROM email_events"))?.n).toBe(1);
    // A legacy row is never exposed as content to a sensitive projection (it is simply 'stored').
    expect((await getEmailContentById(env.LEGACY_DB, "p1", "e_sent"))?.contentState).toBe("stored");

    // Constraints and indexes for the new queries.
    await expect(
      env.LEGACY_DB.prepare("UPDATE emails SET sensitive = 2 WHERE id='e_sent'").run(),
    ).rejects.toThrow();
    await expect(
      env.LEGACY_DB.prepare("UPDATE emails SET content_state = 'weird' WHERE id='e_sent'").run(),
    ).rejects.toThrow();
    const names = (
      await env.LEGACY_DB.prepare("SELECT name FROM sqlite_master WHERE type='index'").all<{
        name: string;
      }>()
    ).results.map((r) => r.name);
    for (const index of [
      "idx_emails_expiring",
      "idx_emails_sensitive_stored",
      "idx_emails_content_retention",
      "idx_emails_recipient_retention",
      "idx_emails_idempotency",
    ]) {
      expect(names).toContain(index);
    }
  });

  it("is safe to apply twice", async () => {
    await applyD1Migrations(env.LEGACY_DB, env.TEST_MIGRATIONS);
    await applyD1Migrations(env.LEGACY_DB, env.TEST_MIGRATIONS);
    expect((await first("SELECT COUNT(*) AS n FROM api_keys"))?.n).toBe(4);
  });

  it("retention queries are served by the partial indexes, not table scans", async () => {
    const plan = async (sql: string) =>
      (await env.DB.prepare(`EXPLAIN QUERY PLAN ${sql}`).all<{ detail: string }>()).results
        .map((r) => r.detail)
        .join(" | ");
    expect(
      await plan(
        "SELECT id, project_id FROM emails INDEXED BY idx_emails_expiring WHERE status='queued' AND expires_at IS NOT NULL AND expires_at <= 'x' ORDER BY expires_at LIMIT 5",
      ),
    ).toMatch(/idx_emails_expiring(?!.*TEMP B-TREE)/);
    expect(
      await plan(
        "SELECT id FROM emails INDEXED BY idx_emails_sensitive_stored WHERE sensitive = 1 AND content_state = 'stored' AND status IN ('sent','delivered','failed','delivery_unknown') ORDER BY updated_at LIMIT 5",
      ),
    ).toMatch(/idx_emails_sensitive_stored(?!.*TEMP B-TREE)/);
    expect(
      await plan(
        "SELECT id FROM emails INDEXED BY idx_emails_content_retention WHERE content_state = 'stored' AND status IN ('sent','delivered','failed','delivery_unknown') AND updated_at < 'x' ORDER BY updated_at LIMIT 5",
      ),
    ).toMatch(/idx_emails_content_retention(?!.*TEMP B-TREE)/);
    expect(
      await plan(
        "SELECT id FROM emails INDEXED BY idx_emails_recipient_retention WHERE content_state = 'purged' AND recipients_purged_at IS NULL AND updated_at < 'x' ORDER BY updated_at LIMIT 5",
      ),
    ).toMatch(/idx_emails_recipient_retention(?!.*TEMP B-TREE)/);
  });
});

describe("fresh database and development compatibility", () => {
  it("the seeded development key keeps full local access and is refused in production", async () => {
    const stored = await env.DB.prepare(
      "SELECT scopes FROM api_keys WHERE prefix='and_dev_'",
    ).first<{ scopes: string }>();
    expect(parseStoredScopes(stored?.scopes)).toEqual(
      expect.arrayContaining([
        "emails:send",
        "emails:content",
        "templates:write",
        "api-keys:read",
        "stats:read",
        "dev:reset",
      ]),
    );
    const provider = new DatabaseApiKeyAuthProvider();
    expect(await provider.authenticate("and_dev_local", env)).toMatchObject({
      scopes: expect.arrayContaining(["emails:content"]),
    });
    expect(
      await provider.authenticate("and_dev_local", withBindings({ ENVIRONMENT: "production" })),
    ).toBeNull();
  });

  it("production never consults the env development key", async () => {
    const { CompositeApiKeyAuthProvider } = await import("../src/lib/auth-provider");
    const composite = new CompositeApiKeyAuthProvider();
    const prod = withBindings({
      ENVIRONMENT: "production",
      ANDERSEND_API_KEY: "and_other_envkey12345",
    });
    expect(await composite.authenticate("and_other_envkey12345", prod)).toBeNull();
  });
});

describe("owner tooling selects least privilege by default", () => {
  it("defaults to the sender preset and never widens silently", () => {
    expect(selectScopes({})).toEqual({ scopes: ["emails:send", "emails:status"], label: "sender" });
    expect(selectScopes({ preset: "admin" })).toMatchObject({ label: "admin" });
    expect(selectScopes({ preset: "root" })).toHaveProperty("error");
    expect(selectScopes({ scopes: "emails:send,emails:*" })).toHaveProperty("error");
    expect(selectScopes({ scopes: "emails:send", preset: "admin" })).toHaveProperty("error");
    expect(selectScopes({ scopes: " emails:status , emails:send " })).toEqual({
      scopes: ["emails:send", "emails:status"],
      label: "custom",
    });
  });
});
