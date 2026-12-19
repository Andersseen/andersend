import {
  buildResolve,
  buildRetentionReport,
  purgeRecipients,
  purgeRetainedContent,
  purgeSettledSensitive,
} from "@andersseen/database";
import { env } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";
import { canonicalizeRequest } from "../src/lib/idempotency";
import { runRetention } from "../src/lib/dispatcher";
import { resolveRetentionConfig } from "../src/lib/retention-config";
import {
  DEV_PROJECT_ID,
  FakeProvider,
  consume,
  get,
  post,
  queuedEmail,
  readJson,
  row,
  rows,
  uniqueKey,
  withBindings,
} from "./helpers";

const NOW = new Date("2030-06-01T00:00:00.000Z");
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString();

/** Inserts a message directly in the given lifecycle state, `days` days after it last changed. */
async function seed(
  status: string,
  days: number,
  extra: { sensitive?: boolean; purged?: boolean; to?: string; key?: string } = {},
) {
  const email = await queuedEmail({
    to: [extra.to ?? "retention@example.com"],
    subject: "Account statement",
    text: "balance 100",
    html: "<p>balance 100</p>",
    variables: { code: "908172" },
    idempotencyKey: extra.key ?? null,
    requestFingerprint: extra.key ? "f".repeat(64) : null,
  });
  await env.DB.prepare(
    "UPDATE emails SET status=?1, updated_at=?2, sensitive=?3, content_state=?4 WHERE id=?5",
  )
    .bind(
      status,
      daysAgo(days),
      extra.sensitive ? 1 : 0,
      extra.purged ? "purged" : "stored",
      email.id,
    )
    .run();
  return email.id;
}
const content = (id: string) =>
  row<{
    subject: string;
    html: string | null;
    text: string | null;
    variables: string | null;
    content_state: string;
  }>("SELECT subject, html, text, variables, content_state FROM emails WHERE id=?1", id);
const policy = { contentDays: 30, recipientDays: 90 };

describe("retention never purges what a delivery attempt still needs", () => {
  it("leaves queued and processing messages alone, however old", async () => {
    const queued = await seed("queued", 400);
    const processing = await seed("processing", 400);
    const sensitiveQueued = await seed("queued", 400, { sensitive: true });
    const sensitiveProcessing = await seed("processing", 400, { sensitive: true });

    await purgeRetainedContent(env.DB, { now: NOW, limit: 100, contentDays: 30 });
    await purgeSettledSensitive(env.DB, { now: NOW, limit: 100 });
    await purgeRecipients(env.DB, { now: NOW, limit: 100, recipientDays: 90 });

    for (const id of [queued, processing, sensitiveQueued, sensitiveProcessing]) {
      expect((await content(id))?.content_state, id).toBe("stored");
      expect((await content(id))?.html).toBe("<p>balance 100</p>");
    }
  });

  it("does not touch ownership of an in-flight attempt", async () => {
    const id = await seed("processing", 400);
    await env.DB.prepare(
      "UPDATE emails SET processing_token='live', lease_expires_at=?1 WHERE id=?2",
    )
      .bind(daysAgo(-1), id)
      .run();
    await runRetention(withBindings({ RETENTION_MODE: "enforce" }), NOW);
    expect(
      await row("SELECT status, processing_token, lease_expires_at FROM emails WHERE id=?1", id),
    ).toEqual({ status: "processing", processing_token: "live", lease_expires_at: daysAgo(-1) });
  });

  it("keeps recently settled regular content and erases it after the window, keeping metadata", async () => {
    const fresh = await seed("sent", 29);
    const old = await seed("sent", 31);
    const failed = await seed("failed", 31);
    const unknown = await seed("delivery_unknown", 31);

    const result = await purgeRetainedContent(env.DB, { now: NOW, limit: 100, contentDays: 30 });

    expect(result.purged).toBeGreaterThanOrEqual(3);
    expect((await content(fresh))?.content_state).toBe("stored");
    for (const id of [old, failed, unknown]) {
      expect(await content(id), id).toEqual({
        subject: "",
        html: null,
        text: null,
        variables: null,
        content_state: "purged",
      });
    }
    // Lifecycle metadata survives: status, ids, timestamps; and one sanitized event records it.
    expect(
      await row("SELECT status, provider_message_id, created_at FROM emails WHERE id=?1", old),
    ).toMatchObject({ status: "sent" });
    const events = await rows<{ type: string; payload: string }>(
      "SELECT type, payload FROM email_events WHERE email_id=?1 AND type='content_purged'",
      old,
    );
    expect(events).toHaveLength(1);
    expect(JSON.parse(events[0]!.payload)).toEqual({ reason: "retention" });
  });

  it("erases settled sensitive content that an older Worker left behind (safety net)", async () => {
    const left = await seed("sent", 0, { sensitive: true });
    const pending = await seed("queued", 0, { sensitive: true });
    await purgeSettledSensitive(env.DB, { now: NOW, limit: 100 });
    expect((await content(left))?.content_state).toBe("purged");
    expect((await content(pending))?.content_state).toBe("stored");
  });
});

describe("cleanup is bounded, idempotent and concurrency-safe", () => {
  it("honours the batch limit and is repeatable", async () => {
    const ids = [await seed("sent", 60), await seed("sent", 61), await seed("sent", 62)];
    const first = await purgeRetainedContent(env.DB, { now: NOW, limit: 2, contentDays: 30 });
    expect(first.purged).toBe(2);
    // Oldest first: the 60-day-old row is the one left.
    const remaining = await rows<{ id: string }>(
      "SELECT id FROM emails WHERE id IN (?1,?2,?3) AND content_state='stored'",
      ...ids,
    );
    expect(remaining.map((r) => r.id)).toEqual([ids[0]]);
    await purgeRetainedContent(env.DB, { now: NOW, limit: 50, contentDays: 30 });
    const again = await purgeRetainedContent(env.DB, { now: NOW, limit: 50, contentDays: 30 });
    expect(again.purged).toBe(0);
    for (const id of ids) {
      expect(
        await rows("SELECT id FROM email_events WHERE email_id=?1 AND type='content_purged'", id),
        id,
      ).toHaveLength(1);
    }
  });

  it("two overlapping runs purge each row exactly once (one event each)", async () => {
    const ids = [] as string[];
    for (let i = 0; i < 6; i++) ids.push(await seed("sent", 45));
    const runs = await Promise.all([
      purgeRetainedContent(env.DB, { now: NOW, limit: 50, contentDays: 30 }),
      purgeRetainedContent(env.DB, { now: NOW, limit: 50, contentDays: 30 }),
      purgeRetainedContent(env.DB, { now: NOW, limit: 50, contentDays: 30 }),
    ]);
    expect(runs.reduce((sum, r) => sum + r.purged, 0)).toBeGreaterThanOrEqual(6);
    for (const id of ids) {
      expect((await content(id))?.content_state).toBe("purged");
      expect(
        await rows("SELECT 1 FROM email_events WHERE email_id=?1 AND type='content_purged'", id),
      ).toHaveLength(1);
    }
  });

  it("recipient addresses are erased only after content, on their own longer window", async () => {
    const recent = await seed("sent", 40, { purged: true, to: "keep-me@example.com" });
    const old = await seed("sent", 120, { purged: true, to: "erase-me@example.com" });
    const stillHasContent = await seed("sent", 500, { to: "has-content@example.com" });

    await purgeRecipients(env.DB, { now: NOW, limit: 100, recipientDays: 90 });

    const to = (id: string) =>
      row<{ to_addresses: string; reply_to: string | null; recipients_purged_at: string | null }>(
        "SELECT to_addresses, reply_to, recipients_purged_at FROM emails WHERE id=?1",
        id,
      );
    expect((await to(recent))?.to_addresses).toContain("keep-me@example.com");
    expect(await to(old)).toMatchObject({
      to_addresses: "[]",
      reply_to: null,
      recipients_purged_at: NOW.toISOString(),
    });
    expect((await to(stillHasContent))?.to_addresses).toContain("has-content@example.com");
  });

  it("enforce mode erases; report mode only counts and changes nothing", async () => {
    const id = await seed("sent", 90);
    const logs = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const report = await runRetention(
      withBindings({ RETENTION_MODE: "report" }),
      new Date("2030-06-01T00:15:00.000Z"),
    );
    logs.mockRestore();
    expect(report.mode).toBe("report");
    expect(report.eligible?.contentPastRetention).toBeGreaterThanOrEqual(1);
    expect((await content(id))?.content_state).toBe("stored");

    const enforced = await runRetention(withBindings({ RETENTION_MODE: "enforce" }), NOW);
    expect(enforced.purgedContent).toBeGreaterThanOrEqual(1);
    expect((await content(id))?.content_state).toBe("purged");
  });

  it("the dry-run report selects counts only, never content", () => {
    const sql = Object.values(buildRetentionReport({ now: NOW, policy }))
      .map((s) => s.sql)
      .join("\n");
    expect(sql).not.toMatch(/\b(html|text|subject|variables|to_addresses)\b\s*(,|FROM)/i);
    expect(sql.match(/COUNT\(\*\)/g)?.length ?? 0).toBeGreaterThanOrEqual(3);
  });

  it("retention configuration fails safe", () => {
    const cfg = (vars: Record<string, unknown>) => resolveRetentionConfig(withBindings(vars));
    expect(cfg({ RETENTION_MODE: "enforce" }).mode).toBe("enforce");
    for (const mode of [undefined, "", "ENFORCE", "delete", "true"]) {
      expect(cfg({ RETENTION_MODE: mode }).mode, String(mode)).toBe("report");
    }
    expect(cfg({ RETENTION_CONTENT_DAYS: "0" }).contentDays).toBe(30);
    expect(cfg({ RETENTION_CONTENT_DAYS: "abc" }).contentDays).toBe(30);
    expect(cfg({ RETENTION_CONTENT_DAYS: "7" }).contentDays).toBe(7);
    // Recipients are never erased before the content window; 0 disables.
    expect(
      cfg({ RETENTION_CONTENT_DAYS: "60", RETENTION_RECIPIENT_DAYS: "10" }).recipientDays,
    ).toBe(60);
    expect(cfg({ RETENTION_RECIPIENT_DAYS: "0" }).recipientDays).toBe(0);
  });
});

describe("idempotency survives content removal", () => {
  it("replays a purged message with the same id, without recreating a body or a second email", async () => {
    const key = uniqueKey("purged");
    const body = { to: ["replay@example.com"], subject: "Receipt 77", text: "Total 77" };
    const first = await post(body, { "Idempotency-Key": key });
    const { id } = await readJson(first);
    await consume({ emailId: id, projectId: DEV_PROJECT_ID }, { provider: new FakeProvider() });
    await env.DB.prepare("UPDATE emails SET updated_at=?1 WHERE id=?2").bind(daysAgo(90), id).run();
    await purgeRetainedContent(env.DB, { now: NOW, limit: 100, contentDays: 30 });
    expect((await content(id))?.content_state).toBe("purged");
    const before = await row<{ n: number }>("SELECT COUNT(*) AS n FROM emails");
    const dispatches = await row<{ n: number }>("SELECT COUNT(*) AS n FROM email_dispatches");

    const replay = await post(body, { "Idempotency-Key": key });
    expect(replay.status).toBe(202);
    expect(replay.headers.get("Idempotent-Replayed")).toBe("true");
    expect((await readJson(replay)).id).toBe(id);
    // A conflicting payload is still detected from the stored fingerprint.
    expect((await post({ ...body, text: "Total 78" }, { "Idempotency-Key": key })).status).toBe(
      409,
    );

    expect(await row("SELECT COUNT(*) AS n FROM emails")).toEqual(before);
    expect(await row("SELECT COUNT(*) AS n FROM email_dispatches")).toEqual(dispatches);
    expect(await content(id)).toMatchObject({ html: null, text: null, subject: "" });
  });

  it("keeps the idempotency record (key + fingerprint) when content and recipients are erased", async () => {
    const id = await seed("sent", 400, { key: uniqueKey("kept") });
    await purgeRetainedContent(env.DB, { now: NOW, limit: 100, contentDays: 30 });
    await purgeRecipients(env.DB, { now: NOW, limit: 100, recipientDays: 90 });
    expect(
      await row(
        "SELECT idempotency_key IS NOT NULL AS k, length(request_fingerprint) AS f FROM emails WHERE id=?1",
        id,
      ),
    ).toEqual({ k: 1, f: 64 });
  });

  it("a purged message cannot be reconstructed or resent by recovery", async () => {
    const id = await seed("delivery_unknown", 90);
    await purgeRetainedContent(env.DB, { now: NOW, limit: 100, contentDays: 30 });
    await env.DB.batch(
      buildResolve({
        projectSlug: "andersseen-personal",
        emailId: id,
        outcome: "resend",
        now: NOW,
      }).map((s) => env.DB.prepare(s.sql).bind(...s.params)),
    );
    expect(
      (await row<{ status: string }>("SELECT status FROM emails WHERE id=?1", id))?.status,
    ).toBe("delivery_unknown");
    const provider = new FakeProvider();
    await consume({ emailId: id, projectId: DEV_PROJECT_ID }, { provider });
    expect(provider.calls).toBe(0);
    const res = await readJson(await get(`/v1/emails/${id}/content`));
    expect(res).toMatchObject({ contentState: "purged", html: null, text: null, subject: null });
  });

  it("fingerprints computed before message policy existed still match (canonical v1 is unchanged)", () => {
    const base = { to: ["b@x.dev", "a@x.dev"], subject: "s", text: "t" } as never;
    // Frozen v1 canonical form: any change here would invalidate stored fingerprints.
    expect(canonicalizeRequest(base, "F <f@x.dev>")).toBe(
      '{"bcc":[],"cc":[],"from":"F <f@x.dev>","html":null,"replyTo":null,"subject":"s","template":null,"text":"t","to":["a@x.dev","b@x.dev"],"v":1,"variables":null}',
    );
    expect(
      canonicalizeRequest({ ...(base as object), sensitive: false } as never, "F <f@x.dev>"),
    ).toBe(canonicalizeRequest(base, "F <f@x.dev>"));
    expect(
      canonicalizeRequest({ ...(base as object), sensitive: true } as never, "F <f@x.dev>"),
    ).not.toBe(canonicalizeRequest(base, "F <f@x.dev>"));
  });

  it("a legacy-format row (no fingerprint) is still treated as a replay, never a second send", async () => {
    const key = uniqueKey("legacy");
    const email = await queuedEmail({ idempotencyKey: key });
    const res = await post(
      { to: ["x@example.com"], subject: "different", text: "different" },
      { "Idempotency-Key": key },
    );
    expect(res.status).toBe(202);
    expect((await readJson(res)).id).toBe(email.id);
  });
});
