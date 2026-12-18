import {
  buildResolve,
  claimEmail,
  completeUnknown,
  expireDueEmails,
  markSendStarted,
  reconcileStaleClaims,
} from "@andersseen/database";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { runMaintenance } from "../src/lib/dispatcher";
import {
  DEV_PROJECT_ID,
  FakeProvider,
  FakeQueue,
  consume,
  post,
  queuedEmail,
  readJson,
  rejectWith,
  row,
  rows,
  uniqueKey,
  withBindings,
} from "./helpers";

const T0 = new Date("2030-01-01T00:00:00.000Z");
const at = (seconds: number) => new Date(T0.getTime() + seconds * 1000);
const job = (emailId: string) => ({ emailId, projectId: DEV_PROJECT_ID });

/** A queued email with a deadline `seconds` after T0 (direct insert: the clock is injected). */
async function withDeadline(seconds: number | null, extra: Record<string, unknown> = {}) {
  const email = await queuedEmail({
    subject: "Your code is 551122",
    text: "Your code is 551122",
    html: "<p>551122</p>",
    ...extra,
  });
  await env.DB.prepare("UPDATE emails SET expires_at = ?1 WHERE id = ?2")
    .bind(seconds === null ? null : at(seconds).toISOString(), email.id)
    .run();
  return email.id;
}
const state = (id: string) =>
  row<{ status: string; error_code: string | null; content_state: string; html: string | null }>(
    "SELECT status, error_code, content_state, html FROM emails WHERE id = ?1",
    id,
  );

describe("expiry at acceptance", () => {
  it("gives sensitive messages a default bounded lifetime and honours an explicit one", async () => {
    const accepted = async (body: Record<string, unknown>) => {
      const before = Date.now();
      const res = await post(
        { to: ["a@example.com"], subject: "s", text: "t", ...body },
        { "Idempotency-Key": uniqueKey() },
      );
      const { id } = await readJson(res);
      const stored = await row<{ expires_at: string | null }>(
        "SELECT expires_at FROM emails WHERE id = ?1",
        id,
      );
      return { before, expiresAt: stored?.expires_at ? Date.parse(stored.expires_at) : null };
    };
    const sensitive = await accepted({ sensitive: true });
    expect(sensitive.expiresAt! - sensitive.before).toBeGreaterThan(14 * 60_000);
    expect(sensitive.expiresAt! - sensitive.before).toBeLessThan(16 * 60_000);
    const explicit = await accepted({ expiresInSeconds: 120 });
    expect(explicit.expiresAt! - explicit.before).toBeLessThan(125_000);
    expect((await accepted({})).expiresAt).toBeNull();
  });

  it("rejects an over-long lifetime for a sensitive message", async () => {
    const res = await post({
      to: ["a@example.com"],
      subject: "s",
      text: "t",
      sensitive: true,
      expiresInSeconds: 200_000,
    });
    expect(res.status).toBe(422);
  });
});

describe("an expired message never reaches the provider", () => {
  it("is failed (not sent) when a delayed queue delivery arrives after the deadline", async () => {
    const id = await withDeadline(60);
    const provider = new FakeProvider();

    const result = await consume(job(id), { provider, now: () => at(61) });

    expect(result.acked).toBe(true);
    expect(provider.calls).toBe(0);
    expect(await state(id)).toMatchObject({ status: "failed", error_code: "message_expired" });
    expect(
      await row("SELECT claim_count, send_attempts, send_started_at FROM emails WHERE id=?1", id),
    ).toEqual({
      claim_count: 0,
      send_attempts: 0,
      send_started_at: null,
    });
  });

  it("sends one that is still valid", async () => {
    const id = await withDeadline(60);
    const provider = new FakeProvider();
    await consume(job(id), { provider, now: () => at(59) });
    expect(provider.calls).toBe(1);
    expect((await state(id))?.status).toBe("delivered");
  });

  it("refuses to claim an expired message at the claim itself", async () => {
    const id = await withDeadline(60);
    const claim = (now: Date) =>
      claimEmail(env.DB, {
        projectId: DEV_PROJECT_ID,
        emailId: id,
        token: "t",
        now,
        leaseMs: 1000,
        maxClaims: 5,
      });
    expect(await claim(at(60))).toBeNull();
    expect(await claim(at(100))).toBeNull();
    expect((await state(id))?.status).toBe("queued");
  });

  it("refuses to START a send for a claim that outlived the deadline (marker is deadline-guarded)", async () => {
    const id = await withDeadline(60);
    const claimed = await claimEmail(env.DB, {
      projectId: DEV_PROJECT_ID,
      emailId: id,
      token: "tok",
      now: at(10),
      leaseMs: 600_000,
      maxClaims: 5,
    });
    expect(claimed).not.toBeNull();
    const owner = { projectId: DEV_PROJECT_ID, emailId: id, token: "tok" };
    expect(await markSendStarted(env.DB, owner, at(61))).toBe(false);
    expect(
      (
        await row<{ send_started_at: string | null }>(
          "SELECT send_started_at FROM emails WHERE id=?1",
          id,
        )
      )?.send_started_at,
    ).toBeNull();
  });

  it("does not schedule a retry that would run after the deadline", async () => {
    const id = await withDeadline(20); // first retry delay is 30s
    const provider = new FakeProvider(rejectWith("E_RATE_LIMIT_EXCEEDED", "retryable"));

    await consume(job(id), { provider, now: () => at(1) });

    expect(provider.calls).toBe(1);
    expect(await state(id)).toMatchObject({ status: "failed", error_code: "message_expired" });
    expect(
      await rows("SELECT * FROM email_dispatches WHERE email_id=?1 AND status='pending'", id),
    ).toHaveLength(0);
  });

  it("still retries inside the deadline", async () => {
    const id = await withDeadline(3600);
    const provider = new FakeProvider(rejectWith("E_RATE_LIMIT_EXCEEDED", "retryable"));
    await consume(job(id), { provider, now: () => at(1) });
    expect((await state(id))?.status).toBe("queued");
    expect(
      await rows("SELECT * FROM email_dispatches WHERE email_id=?1 AND reason='retry'", id),
    ).toHaveLength(1);
  });
});

describe("maintenance, recovery and reconciliation honour the deadline", () => {
  it("fails queued messages past their deadline and never re-publishes them", async () => {
    const queue = new FakeQueue();
    const expired = await withDeadline(30);
    const valid = await withDeadline(100_000);
    const none = await withDeadline(null);

    const summary = await runMaintenance(withBindings({ EMAIL_QUEUE: queue }), at(11 * 60));

    expect(summary.expired.expired).toBeGreaterThanOrEqual(1);
    expect((await state(expired))?.status).toBe("failed");
    expect((await state(expired))?.error_code).toBe("message_expired");
    expect(queue.sent).not.toContainEqual(expect.objectContaining({ emailId: expired }));
    // Valid ones are re-armed (they were stale), exactly as before.
    expect(queue.sent).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ emailId: valid }),
        expect.objectContaining({ emailId: none }),
      ]),
    );
  });

  it("expiry sweep is idempotent and bounded", async () => {
    for (let i = 0; i < 3; i++) await withDeadline(5);
    const first = await expireDueEmails(env.DB, { now: at(10), limit: 2 });
    expect(first.expired).toBe(2);
    const second = await expireDueEmails(env.DB, { now: at(10), limit: 50 });
    expect(second.expired).toBeGreaterThanOrEqual(1);
    expect((await expireDueEmails(env.DB, { now: at(10), limit: 50 })).expired).toBe(0);
  });

  async function stranded(deadline: number, sendStarted: boolean) {
    const id = await withDeadline(deadline, { text: "code 551122" });
    await env.DB.prepare(
      "UPDATE emails SET status='processing', processing_token='dead', lease_expires_at=?1, claim_count=1, send_started_at=?2 WHERE id=?3",
    )
      .bind(at(5).toISOString(), sendStarted ? at(4).toISOString() : null, id)
      .run();
    return id;
  }

  it("stale claim, send never started, past the deadline: failed as expired, NOT re-queued", async () => {
    const id = await stranded(30, false);
    const result = await reconcileStaleClaims(env.DB, { now: at(600), limit: 50, maxClaims: 10 });
    expect(result.expired).toBeGreaterThanOrEqual(1);
    expect(await state(id)).toMatchObject({ status: "failed", error_code: "message_expired" });
    expect(
      await rows("SELECT * FROM email_dispatches WHERE email_id=?1 AND status='pending'", id),
    ).toHaveLength(0);
  });

  it("stale claim, send never started, still valid: re-queued as before", async () => {
    const id = await stranded(100_000, false);
    await reconcileStaleClaims(env.DB, { now: at(600), limit: 50, maxClaims: 10 });
    expect((await state(id))?.status).toBe("queued");
  });

  it("stale claim whose send STARTED stays delivery_unknown even past the deadline (never failed, never resent)", async () => {
    const id = await stranded(30, true);
    const provider = new FakeProvider();
    await reconcileStaleClaims(env.DB, { now: at(600), limit: 50, maxClaims: 10 });
    expect((await state(id))?.status).toBe("delivery_unknown");
    await runMaintenance(withBindings({ EMAIL_QUEUE: new FakeQueue() }), at(2 * 3600));
    await consume(job(id), { provider, now: () => at(2 * 3600) });
    expect(provider.calls).toBe(0);
    expect((await state(id))?.status).toBe("delivery_unknown");
  });

  it("an expired lease is not proof of failure: a sensitive ambiguous message is scrubbed but stays unknown", async () => {
    const id = await withDeadline(30);
    await env.DB.prepare("UPDATE emails SET sensitive=1 WHERE id=?1").bind(id).run();
    await env.DB.prepare(
      "UPDATE emails SET status='processing', processing_token='dead', lease_expires_at=?1, claim_count=1, send_started_at=?2 WHERE id=?3",
    )
      .bind(at(5).toISOString(), at(4).toISOString(), id)
      .run();
    await reconcileStaleClaims(env.DB, { now: at(600), limit: 50, maxClaims: 10 });
    expect(await state(id)).toMatchObject({
      status: "delivery_unknown",
      content_state: "purged",
      html: null,
    });
  });
});

describe("operator recovery never replays an expired, sensitive or purged message", () => {
  async function unknown(extra: {
    deadline?: number | null;
    sensitive?: boolean;
    purged?: boolean;
  }) {
    const id = await withDeadline(extra.deadline ?? null);
    await env.DB.prepare(
      "UPDATE emails SET status='delivery_unknown', sensitive=?1, content_state=?2, send_attempts=1 WHERE id=?3",
    )
      .bind(extra.sensitive ? 1 : 0, extra.purged ? "purged" : "stored", id)
      .run();
    return id;
  }
  const resend = async (id: string, now: Date) => {
    await env.DB.batch(
      buildResolve({ projectSlug: "andersseen-personal", emailId: id, outcome: "resend", now }).map(
        (s) => env.DB.prepare(s.sql).bind(...s.params),
      ),
    );
    return (await state(id))?.status;
  };

  it("refuses an expired message", async () => {
    const id = await unknown({ deadline: 60 });
    expect(await resend(id, at(120))).toBe("delivery_unknown");
    expect(await rows("SELECT * FROM email_dispatches WHERE email_id=?1", id)).toHaveLength(0);
  });

  it("refuses a purged message", async () => {
    expect(await resend(await unknown({ purged: true }), at(1))).toBe("delivery_unknown");
  });

  it("refuses a sensitive message", async () => {
    expect(await resend(await unknown({ sensitive: true }), at(1))).toBe("delivery_unknown");
  });

  it("still allows a valid regular message to be resent (explicit operator choice)", async () => {
    const id = await unknown({ deadline: 3600 });
    expect(await resend(id, at(1))).toBe("queued");
    expect(
      await rows("SELECT * FROM email_dispatches WHERE email_id=?1 AND status='pending'", id),
    ).toHaveLength(1);
  });

  it("marking sent/failed still works for an expired ambiguous message (it is just not resendable)", async () => {
    const id = await unknown({ deadline: 60 });
    await env.DB.batch(
      buildResolve({
        projectSlug: "andersseen-personal",
        emailId: id,
        outcome: "failed",
        now: at(120),
      }).map((s) => env.DB.prepare(s.sql).bind(...s.params)),
    );
    expect((await state(id))?.status).toBe("failed");
  });

  it("completeUnknown on a sensitive claim erases it atomically", async () => {
    const id = await withDeadline(null);
    await env.DB.prepare("UPDATE emails SET sensitive=1 WHERE id=?1").bind(id).run();
    await claimEmail(env.DB, {
      projectId: DEV_PROJECT_ID,
      emailId: id,
      token: "x",
      now: at(1),
      leaseMs: 1e6,
      maxClaims: 5,
    });
    await completeUnknown(
      env.DB,
      { projectId: DEV_PROJECT_ID, emailId: id, token: "x" },
      { code: "c" },
      at(2),
    );
    expect(await state(id)).toMatchObject({
      status: "delivery_unknown",
      content_state: "purged",
      html: null,
    });
  });
});
