import {
  findIdempotentEmail,
  reconcileStaleClaims,
  redispatchStaleQueued,
} from "@andersseen/database";
import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

const BEFORE = "0007_queue_reliability.sql";
const first = (sql: string, ...p: unknown[]) =>
  env.LEGACY_DB.prepare(sql)
    .bind(...p)
    .first<Record<string, unknown>>();

describe("migration 0007 on a database created by 0001-0006", () => {
  it("upgrades in place, preserving rows and handling legacy states conservatively", async () => {
    const all = env.TEST_MIGRATIONS;
    expect(all.map((m) => m.name)).toContain(BEFORE);
    const old = all.filter((m) => m.name < BEFORE);
    expect(old).toHaveLength(6);

    await applyD1Migrations(env.LEGACY_DB, old);
    const t = "2026-01-01T00:00:00.000Z";
    await env.LEGACY_DB.batch([
      env.LEGACY_DB.prepare(
        "INSERT INTO projects (id, name, slug, created_at, updated_at) VALUES ('p1','P','p',?1,?1)",
      ).bind(t),
      ...(["queued", "processing", "delivered"] as const).map((status) =>
        env.LEGACY_DB.prepare(
          "INSERT INTO emails (id, project_id, idempotency_key, from_address, to_addresses, subject, status, queued_at, created_at, updated_at) VALUES (?1,'p1',?2,'a@x.dev','[\"b@x.dev\"]','s',?3,?4,?4,?4)",
        ).bind(`email_${status}`, `key-${status}`, status, t),
      ),
      env.LEGACY_DB.prepare(
        "INSERT INTO email_events (id, email_id, type, created_at) VALUES ('evt1','email_queued','queued',?1)",
      ).bind(t),
    ]);

    // Upgrade: apply the full list; already-applied migrations are skipped.
    await applyD1Migrations(env.LEGACY_DB, all);

    // Existing records preserved, new columns defaulted, constraints intact.
    expect((await first("SELECT COUNT(*) AS n FROM emails"))?.n).toBe(3);
    expect(
      await first(
        "SELECT request_fingerprint, claim_count, send_attempts, send_started_at, processing_token FROM emails WHERE id='email_queued'",
      ),
    ).toEqual({
      request_fingerprint: null,
      claim_count: 0,
      send_attempts: 0,
      send_started_at: null,
      processing_token: null,
    });
    expect((await first("SELECT COUNT(*) AS n FROM email_events"))?.n).toBe(1);
    // A legacy processing row gets a grace lease (updated_at + 15 minutes).
    expect(
      (await first("SELECT lease_expires_at AS l FROM emails WHERE id='email_processing'"))?.l,
    ).toBe("2026-01-01T00:15:00.000Z");
    // Project-scoped idempotency still enforced, legacy rows have no fingerprint.
    await expect(
      env.LEGACY_DB.prepare(
        "INSERT INTO emails (id, project_id, idempotency_key, from_address, to_addresses, subject, status, created_at, updated_at) VALUES ('d','p1','key-queued','a','[]','s','queued',?1,?1)",
      )
        .bind(t)
        .run(),
    ).rejects.toThrow();
    expect((await findIdempotentEmail(env.LEGACY_DB, "p1", "key-queued"))?.fingerprint).toBeNull();

    // Legacy `processing` is never re-queued: after the grace period it becomes delivery_unknown.
    const later = new Date("2026-01-01T01:00:00.000Z");
    const rec = await reconcileStaleClaims(env.LEGACY_DB, { now: later, limit: 10, maxClaims: 10 });
    expect(rec).toEqual({ released: 0, unknown: 1, exhausted: 0, expired: 0 });
    expect((await first("SELECT status FROM emails WHERE id='email_processing'"))?.status).toBe(
      "delivery_unknown",
    );
    // Legacy `queued` rows (queue message possibly lost) are re-armed through the outbox.
    const re = await redispatchStaleQueued(env.LEGACY_DB, {
      now: later,
      limit: 10,
      staleAfterMs: 600_000,
      maxDispatches: 5,
    });
    expect(re.redispatched).toBe(1);
    expect(
      await first("SELECT reason, status FROM email_dispatches WHERE email_id='email_queued'"),
    ).toEqual({ reason: "redispatch", status: "pending" });
    // Terminal rows untouched.
    expect((await first("SELECT status FROM emails WHERE id='email_delivered'"))?.status).toBe(
      "delivered",
    );
  });

  it("a fresh install has the full schema, indexes and a working outbox", async () => {
    const tables = await env.DB.prepare("SELECT name FROM sqlite_master WHERE type='table'").all<{
      name: string;
    }>();
    expect(tables.results.map((r) => r.name)).toContain("email_dispatches");
    const indexes = await env.DB.prepare("SELECT name FROM sqlite_master WHERE type='index'").all<{
      name: string;
    }>();
    const names = indexes.results.map((r) => r.name);
    for (const expected of [
      "idx_dispatches_due",
      "idx_dispatches_one_pending",
      "idx_emails_stale_claims",
      "idx_emails_idempotency",
    ]) {
      expect(names).toContain(expected);
    }
  });
});
