import {
  acceptEmail,
  getEmailById,
  leaseDispatch,
  leaseDueDispatches,
  markDispatched,
} from "@andersseen/database";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import {
  DISPATCH_LIMITS,
  dispatchAccepted,
  runDispatcher,
  runMaintenance,
} from "../src/lib/dispatcher";
import {
  DEV_PROJECT_ID,
  FakeProvider,
  FakeQueue,
  basicBody,
  consume,
  post,
  readJson,
  row,
  rows,
  uniqueKey,
  withBindings,
} from "./helpers";

const minutes = (n: number, from = new Date()) => new Date(from.getTime() + n * 60_000);

async function accept(queue: FakeQueue, extra: Record<string, unknown> = {}) {
  const response = await post(basicBody(extra), {}, withBindings({ EMAIL_QUEUE: queue }));
  expect(response.status).toBe(202);
  return (await readJson(response)).id as string;
}

describe("durable acceptance (transactional outbox)", () => {
  it("persists email, first event and dispatch intent, then publishes immediately", async () => {
    const queue = new FakeQueue();
    const id = await accept(queue);
    expect(queue.sent).toEqual([
      expect.objectContaining({ emailId: id, projectId: DEV_PROJECT_ID }),
    ]);
    expect((await rows("SELECT type FROM email_events WHERE email_id = ?", id)).length).toBe(1);
    const dispatch = await row<{ status: string; attempts: number; reason: string }>(
      "SELECT status, attempts, reason FROM email_dispatches WHERE email_id = ?",
      id,
    );
    expect(dispatch).toMatchObject({ status: "dispatched", attempts: 1, reason: "accepted" });
  });

  it("rolls back email, event and intent together when any part of acceptance fails", async () => {
    const failingBatch = new Proxy(env.DB, {
      get(target, prop) {
        if (prop === "batch") {
          // Append a statement that violates a NOT NULL constraint: the whole batch must roll back.
          return (statements: D1PreparedStatement[]) =>
            target.batch([
              ...statements,
              target.prepare("INSERT INTO email_dispatches (id) VALUES (NULL)"),
            ]);
        }
        const value = (target as unknown as Record<string | symbol, unknown>)[prop];
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const id = `email_atomic_${Date.now()}`;
    await expect(
      acceptEmail(failingBatch, {
        id,
        projectId: DEV_PROJECT_ID,
        from: "a@example.com",
        to: ["b@example.com"],
        subject: "s",
        html: null,
        text: "t",
      }),
    ).rejects.toThrow();
    expect(await row("SELECT id FROM emails WHERE id = ?", id)).toBeNull();
    expect(await rows("SELECT id FROM email_events WHERE email_id = ?", id)).toHaveLength(0);
    expect(await rows("SELECT id FROM email_dispatches WHERE email_id = ?", id)).toHaveLength(0);
  });

  it("returns 202 with the intent retained when queue publication fails, and recovers it", async () => {
    const queue = new FakeQueue();
    queue.failNext = 1;
    const id = await accept(queue);
    expect(queue.sent).toHaveLength(0);
    const pending = await row<{ status: string; attempts: number; last_error_code: string }>(
      "SELECT status, attempts, last_error_code FROM email_dispatches WHERE email_id = ?",
      id,
    );
    expect(pending).toMatchObject({
      status: "pending",
      attempts: 1,
      last_error_code: "queue_send_failed",
    });
    expect((await getEmailById(env.DB, DEV_PROJECT_ID, id))?.status).toBe("queued");

    // Not due yet: backoff is respected.
    const early = await runDispatcher(withBindings({ EMAIL_QUEUE: queue }), new Date());
    expect(early.published).toBe(0);

    // Recovery pass after the backoff.
    const summary = await runMaintenance(withBindings({ EMAIL_QUEUE: queue }), minutes(10));
    expect(summary.dispatch.published).toBeGreaterThanOrEqual(1);
    expect(queue.sent).toContainEqual(expect.objectContaining({ emailId: id }));

    // And the recovered job is processed exactly once.
    const provider = new FakeProvider();
    await consume({ emailId: id, projectId: DEV_PROJECT_ID }, { provider, successStatus: "sent" });
    expect(provider.calls).toBe(1);
    expect((await getEmailById(env.DB, DEV_PROJECT_ID, id))?.status).toBe("sent");
  });

  it("exhausts a never-publishable intent: bounded attempts, then a truthful failure", async () => {
    const queue = new FakeQueue();
    queue.failNext = 1_000;
    const id = await accept(queue);
    let now = new Date();
    for (let i = 0; i < DISPATCH_LIMITS.maxAttempts + 2; i++) {
      now = minutes(10, now);
      await runDispatcher(withBindings({ EMAIL_QUEUE: queue }), now);
    }
    const email = await getEmailById(env.DB, DEV_PROJECT_ID, id);
    expect(email).toMatchObject({ status: "failed", errorCode: "dispatch_exhausted" });
    expect(
      await row<{ status: string; attempts: number }>(
        "SELECT status, attempts FROM email_dispatches WHERE email_id = ?",
        id,
      ),
    ).toMatchObject({ status: "exhausted", attempts: DISPATCH_LIMITS.maxAttempts });
    const events = await rows<{ type: string }>(
      "SELECT type FROM email_events WHERE email_id = ? ORDER BY created_at",
      id,
    );
    expect(events.map((e) => e.type)).toEqual(["queued", "failed"]);
  });

  it("publishes at most one batch per run and leaves the rest pending", async () => {
    const queue = new FakeQueue();
    queue.failNext = 1_000; // keep them pending after acceptance
    await Promise.all(Array.from({ length: DISPATCH_LIMITS.batchSize + 5 }, () => accept(queue)));
    queue.failNext = 0;
    await env.DB.prepare(
      "UPDATE email_dispatches SET available_at = '2000-01-01T00:00:00.000Z' WHERE status = 'pending'",
    ).run();
    const pendingBefore = (await rows("SELECT id FROM email_dispatches WHERE status = 'pending'"))
      .length;
    const first = await runDispatcher(withBindings({ EMAIL_QUEUE: queue }), new Date());
    expect(first.published).toBe(DISPATCH_LIMITS.batchSize);
    const pendingAfter = (await rows("SELECT id FROM email_dispatches WHERE status = 'pending'"))
      .length;
    expect(pendingBefore - pendingAfter).toBe(DISPATCH_LIMITS.batchSize);
  });

  it("concurrent dispatchers never publish the same intent twice", async () => {
    const queue = new FakeQueue();
    queue.failNext = 1_000;
    const ids = await Promise.all(Array.from({ length: 12 }, () => accept(queue)));
    queue.failNext = 0;
    await env.DB.prepare(
      "UPDATE email_dispatches SET available_at = '2000-01-01T00:00:00.000Z' WHERE status = 'pending'",
    ).run();
    const bound = withBindings({ EMAIL_QUEUE: queue });
    await Promise.all([
      runDispatcher(bound),
      runDispatcher(bound),
      runDispatcher(bound),
      runDispatcher(bound),
    ]);
    const published = queue.sent
      .map((job) => (job as { emailId: string }).emailId)
      .filter((id) => ids.includes(id));
    expect(published.sort()).toEqual([...ids].sort());
  });

  it("a crash after queue publication but before the outbox update causes a duplicate publish that is harmless", async () => {
    const queue = new FakeQueue();
    queue.failNext = 1;
    const id = await accept(queue); // intent pending
    const t0 = minutes(10);
    const [job] = await leaseDueDispatches(env.DB, {
      now: t0,
      limit: 1,
      leaseMs: 60_000,
      token: "crashed-dispatcher",
    });
    expect(job?.emailId).toBe(id);
    await queue.send({ emailId: id, projectId: DEV_PROJECT_ID }); // published... then the Worker dies

    // While the lease is live nobody else publishes it...
    expect(
      (await runDispatcher(withBindings({ EMAIL_QUEUE: queue }), minutes(0.5, t0))).published,
    ).toBe(0);
    // ...after it expires the intent is published again (at-least-once).
    await runDispatcher(withBindings({ EMAIL_QUEUE: queue }), minutes(5, t0));
    expect(queue.sent.filter((m) => (m as { emailId: string }).emailId === id)).toHaveLength(2);

    const provider = new FakeProvider();
    const job2 = { emailId: id, projectId: DEV_PROJECT_ID };
    await Promise.all([
      consume(job2, { provider, successStatus: "sent" }),
      consume(job2, { provider, successStatus: "sent" }),
    ]);
    expect(provider.calls).toBe(1);
  });

  it("a stale dispatcher cannot mark a re-leased intent dispatched", async () => {
    const queue = new FakeQueue();
    queue.failNext = 1;
    const id = await accept(queue);
    const row1 = await row<{ id: string }>(
      "SELECT id FROM email_dispatches WHERE email_id = ?",
      id,
    );
    const t0 = minutes(10);
    expect(
      await leaseDispatch(env.DB, { id: row1!.id, now: t0, leaseMs: 1_000, token: "A" }),
    ).not.toBeNull();
    expect(
      await leaseDispatch(env.DB, { id: row1!.id, now: t0, leaseMs: 1_000, token: "B" }),
    ).toBeNull();
    expect(
      await leaseDispatch(env.DB, {
        id: row1!.id,
        now: minutes(1, t0),
        leaseMs: 1_000,
        token: "C",
      }),
    ).not.toBeNull();
    expect(await markDispatched(env.DB, { id: row1!.id, token: "A", now: minutes(1, t0) })).toBe(
      false,
    );
    expect(await markDispatched(env.DB, { id: row1!.id, token: "C", now: minutes(1, t0) })).toBe(
      true,
    );
  });

  it("dispatchAccepted never throws even when D1 fails", async () => {
    const result = await dispatchAccepted(withBindings({ DB: null }), "disp_missing");
    expect(result).toEqual({ published: 0, rescheduled: 0, exhausted: 0 });
  });

  it("the legacy idempotency key remains unique per project at the database level", async () => {
    const key = uniqueKey();
    const queue = new FakeQueue();
    await accept(queue); // sanity: unrelated
    const res = await post(
      basicBody(),
      { "Idempotency-Key": key },
      withBindings({ EMAIL_QUEUE: queue }),
    );
    expect(res.status).toBe(202);
    await expect(
      env.DB.prepare(
        "INSERT INTO emails (id, project_id, idempotency_key, from_address, to_addresses, subject, status, created_at, updated_at) VALUES ('dup', ?1, ?2, 'a@b.c', '[]', 's', 'queued', 'x', 'x')",
      )
        .bind(DEV_PROJECT_ID, key)
        .run(),
    ).rejects.toThrow();
  });
});
