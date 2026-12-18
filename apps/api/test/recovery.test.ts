import {
  acceptEmail,
  buildRecoveryReport,
  buildResolve,
  claimEmail,
  markSendStarted,
  reconcileStaleClaims,
  redispatchStaleQueued,
  type Stmt,
} from "@andersseen/database";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { runMaintenance } from "../src/lib/dispatcher";
import { PROCESSING_LIMITS } from "../src/lib/processing-store";
import {
  DEV_PROJECT_ID,
  FakeProvider,
  FakeQueue,
  consume,
  createOtherProject,
  queuedEmail,
  row,
  rows,
  withBindings,
} from "./helpers";

const minutes = (n: number, from = new Date()) => new Date(from.getTime() + n * 60_000);
const run = async (statements: Stmt[]) =>
  env.DB.batch(statements.map((s) => env.DB.prepare(s.sql).bind(...s.params)));
const status = async (id: string) =>
  (await row<{ status: string }>("SELECT status FROM emails WHERE id = ?", id))?.status;

async function makeAmbiguous(extra: Partial<Parameters<typeof queuedEmail>[0]> = {}) {
  const { id } = await queuedEmail(extra);
  const t0 = new Date();
  await claimEmail(env.DB, {
    projectId: DEV_PROJECT_ID,
    emailId: id,
    token: "t",
    now: t0,
    leaseMs: PROCESSING_LIMITS.leaseMs,
    maxClaims: 10,
  });
  await markSendStarted(env.DB, { projectId: DEV_PROJECT_ID, emailId: id, token: "t" }, t0);
  await reconcileStaleClaims(env.DB, { now: minutes(30, t0), limit: 50, maxClaims: 10 });
  expect(await status(id)).toBe("delivery_unknown");
  return id;
}

describe("lost queued emails (crash windows A / E)", () => {
  it("re-publishes a queued email that has no intent (pre-outbox Worker, dropped message)", async () => {
    const { id } = await queuedEmail();
    const queue = new FakeQueue();
    const now = minutes(30);
    const summary = await runMaintenance(withBindings({ EMAIL_QUEUE: queue }), now);
    expect(summary.redispatch.redispatched).toBeGreaterThanOrEqual(1);
    expect(queue.sent).toContainEqual(expect.objectContaining({ emailId: id }));
    const provider = new FakeProvider();
    await consume({ emailId: id, projectId: DEV_PROJECT_ID }, { provider, successStatus: "sent" });
    expect(provider.calls).toBe(1);
  });

  it("does not touch a recently dispatched email, and bounds repeated redispatch", async () => {
    const { email } = await acceptEmail(env.DB, {
      projectId: DEV_PROJECT_ID,
      from: "a@example.com",
      to: ["b@example.com"],
      subject: "s",
      html: null,
      text: "t",
    });
    await env.DB.prepare(
      "UPDATE email_dispatches SET status='dispatched', dispatched_at=? WHERE email_id=?",
    )
      .bind(new Date().toISOString(), email.id)
      .run();
    const limits = { limit: 50, staleAfterMs: 10 * 60_000, maxDispatches: 2 };
    expect((await redispatchStaleQueued(env.DB, { now: minutes(1), ...limits })).redispatched).toBe(
      0,
    );

    // stale: re-armed once (2nd row), then once more reaches the cap and fails the email.
    await redispatchStaleQueued(env.DB, { now: minutes(20), ...limits });
    expect(await rows("SELECT id FROM email_dispatches WHERE email_id = ?", email.id)).toHaveLength(
      2,
    );
    await env.DB.prepare(
      "UPDATE email_dispatches SET status='dispatched', dispatched_at=? WHERE email_id=? AND status='pending'",
    )
      .bind(minutes(20).toISOString(), email.id)
      .run();
    const last = await redispatchStaleQueued(env.DB, { now: minutes(60), ...limits });
    expect(last.exhausted).toBe(1);
    expect(await status(email.id)).toBe("failed");
    expect(
      (await row<{ error_code: string }>("SELECT error_code FROM emails WHERE id = ?", email.id))
        ?.error_code,
    ).toBe("dispatch_exhausted");
  });
});

describe("operator diagnostics", () => {
  it("reports ambiguous, stale and pending work with correlation ids and NO message content", async () => {
    const ambiguous = await makeAmbiguous({
      to: ["secret-recipient@example.com"],
      subject: "TOPSECRET-SUBJECT",
      html: "<p>Your code is 482913</p>",
      text: "Your code is 482913",
      requestId: "req_correlate_me",
    });
    const report = buildRecoveryReport({
      projectSlug: "andersseen-personal",
      now: new Date(),
      limit: 50,
    });
    const results = Object.fromEntries(
      await Promise.all(
        Object.entries(report).map(async ([name, stmt]) => [
          name,
          (
            await env.DB.prepare(stmt.sql)
              .bind(...stmt.params)
              .all()
          ).results,
        ]),
      ),
    );
    const flat = JSON.stringify(results);
    expect(flat).toContain(ambiguous);
    expect(flat).toContain("req_correlate_me");
    for (const forbidden of [
      "secret-recipient",
      "TOPSECRET",
      "482913",
      "and_dev_local",
      "Bearer",
    ]) {
      expect(flat).not.toContain(forbidden);
    }
    expect((results.ambiguous_emails as { emailId: string }[]).map((r) => r.emailId)).toContain(
      ambiguous,
    );
  });

  it("is project-scoped", async () => {
    const other = await createOtherProject(`diag-${Date.now()}`);
    const id = await makeAmbiguous();
    const stmt = buildRecoveryReport({
      projectSlug: other.projectId.replace("proj_", ""),
      now: new Date(),
      limit: 50,
    }).ambiguous_emails;
    const result = await env.DB.prepare(stmt.sql)
      .bind(...stmt.params)
      .all<{ emailId: string }>();
    expect(result.results.map((r) => r.emailId)).not.toContain(id);
  });
});

describe("operator resolution of ambiguous emails", () => {
  const resolve = (o: Partial<Parameters<typeof buildResolve>[0]> & { emailId: string }) =>
    run(
      buildResolve({
        projectSlug: "andersseen-personal",
        outcome: "failed",
        now: new Date(),
        ...o,
      }),
    );

  it("confirms not-sent, atomically with its event", async () => {
    const id = await makeAmbiguous();
    await resolve({ emailId: id, outcome: "failed" });
    expect(await status(id)).toBe("failed");
    const events = await rows<{ type: string; payload: string }>(
      "SELECT type, payload FROM email_events WHERE email_id = ? ORDER BY rowid",
      id,
    );
    expect(events.map((e) => e.type)).toEqual(["processing", "delivery_unknown", "failed"]);
    expect(JSON.parse(events[2]!.payload)).toMatchObject({ source: "operator" });
  });

  it("confirms sent with a provider message id", async () => {
    const id = await makeAmbiguous();
    await resolve({ emailId: id, outcome: "sent", providerMessageId: "pm_confirmed" });
    expect(await row("SELECT status, provider_message_id FROM emails WHERE id = ?", id)).toEqual({
      status: "sent",
      provider_message_id: "pm_confirmed",
    });
  });

  it("resend re-queues through the outbox and the claim guards the single send", async () => {
    const id = await makeAmbiguous();
    await resolve({ emailId: id, outcome: "resend" });
    expect(await status(id)).toBe("queued");
    expect(
      await row(
        "SELECT status, reason FROM email_dispatches WHERE email_id = ? AND status = 'pending'",
        id,
      ),
    ).toEqual({ status: "pending", reason: "operator" });
    const provider = new FakeProvider();
    await Promise.all(
      [1, 2].map(() =>
        consume({ emailId: id, projectId: DEV_PROJECT_ID }, { provider, successStatus: "sent" }),
      ),
    );
    expect(provider.calls).toBe(1);
  });

  it("cannot touch another project's email or an email that is not ambiguous", async () => {
    const other = await createOtherProject(`resolve-${Date.now()}`);
    const id = await makeAmbiguous();
    await resolve({
      emailId: id,
      projectSlug: other.projectId.replace("proj_", ""),
      outcome: "failed",
    });
    expect(await status(id)).toBe("delivery_unknown");

    const { id: queuedId } = await queuedEmail();
    await resolve({ emailId: queuedId, outcome: "failed" });
    expect(await status(queuedId)).toBe("queued");
    expect(
      await rows("SELECT id FROM email_events WHERE email_id = ? AND type = 'failed'", queuedId),
    ).toHaveLength(0);
  });
});

describe("no public administrative surface", () => {
  it("exposes no retry/replay/resolve endpoints", async () => {
    const id = await makeAmbiguous();
    for (const [method, path] of [
      ["POST", `/v1/emails/${id}/retry`],
      ["POST", `/v1/emails/${id}/resend`],
      ["POST", `/v1/emails/${id}/resolve`],
      ["POST", "/v1/admin/retry"],
      ["POST", "/v1/dispatches/run"],
    ] as const) {
      const direct = await createApp().request(
        path,
        { method, headers: { Authorization: "Bearer and_dev_local" } },
        env,
        {
          waitUntil() {},
          passThroughOnException() {},
        } as unknown as ExecutionContext,
      );
      expect([404, 405]).toContain(direct.status);
    }
    expect(await status(id)).toBe("delivery_unknown");
  });

  it("requires authentication for email reads of ambiguous emails", async () => {
    const id = await makeAmbiguous();
    const res = await createApp().request(`/v1/emails/${id}`, {}, env, {
      waitUntil() {},
      passThroughOnException() {},
    } as unknown as ExecutionContext);
    expect(res.status).toBe(401);
  });
});
