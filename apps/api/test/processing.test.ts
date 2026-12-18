import {
  claimEmail,
  completeAccepted,
  markSendStarted,
  reconcileStaleClaims,
} from "@andersseen/database";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { PROCESSING_LIMITS } from "../src/lib/processing-store";
import {
  DEV_PROJECT_ID,
  FakeProvider,
  createOtherProject,
  consume,
  flakyDb,
  queuedEmail,
  rejectWith,
  row,
  rows,
  withBindings,
} from "./helpers";

const minutes = (n: number, from = new Date()) => new Date(from.getTime() + n * 60_000);
const status = async (id: string) =>
  (await row<{ status: string }>("SELECT status FROM emails WHERE id = ?", id))?.status;
const eventTypes = async (id: string) =>
  (
    await rows<{ type: string }>(
      "SELECT type FROM email_events WHERE email_id = ? ORDER BY rowid",
      id,
    )
  ).map((e) => e.type);
const job = (emailId: string) => ({ emailId, projectId: DEV_PROJECT_ID });
const claimParams = (
  emailId: string,
  token: string,
  now = new Date(),
  projectId = DEV_PROJECT_ID,
) => ({
  projectId,
  emailId,
  token,
  now,
  leaseMs: PROCESSING_LIMITS.leaseMs,
  maxClaims: PROCESSING_LIMITS.maxClaims,
});

describe("atomic processing claims", () => {
  it("lets exactly one of many concurrent claimers own the email", async () => {
    const { id } = await queuedEmail();
    const results = await Promise.all(
      Array.from({ length: 8 }, (_, i) => claimEmail(env.DB, claimParams(id, `token-${i}`))),
    );
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(await eventTypes(id)).toEqual(["processing"]);
  });

  it("sends once when the same queue message is delivered concurrently", async () => {
    const { id } = await queuedEmail();
    const provider = new FakeProvider();
    await Promise.all(
      Array.from({ length: 6 }, () => consume(job(id), { provider, successStatus: "sent" })),
    );
    expect(provider.calls).toBe(1);
    expect(await status(id)).toBe("sent");
    expect(await eventTypes(id)).toEqual(["processing", "sent"]);
  });

  it("is a no-op for duplicate messages after completion", async () => {
    const { id } = await queuedEmail();
    const provider = new FakeProvider();
    await consume(job(id), { provider, successStatus: "sent" });
    const again = await consume(job(id), { provider, successStatus: "sent" });
    expect(again.acked).toBe(true);
    expect(provider.calls).toBe(1);
    expect(await eventTypes(id)).toEqual(["processing", "sent"]);
  });

  it("scopes claims to the project", async () => {
    const other = await createOtherProject(`claims-${Date.now()}`);
    const { id } = await queuedEmail();
    expect(await claimEmail(env.DB, claimParams(id, "t", new Date(), other.projectId))).toBeNull();
    expect(await status(id)).toBe("queued");
    const provider = new FakeProvider();
    await consume({ emailId: id, projectId: other.projectId }, { provider });
    expect(provider.calls).toBe(0);
    expect(await status(id)).toBe("queued");
  });

  it("does not claim a retry before it is due", async () => {
    const { id } = await queuedEmail();
    await env.DB.prepare("UPDATE emails SET next_attempt_at = ? WHERE id = ?")
      .bind(minutes(5).toISOString(), id)
      .run();
    expect(await claimEmail(env.DB, claimParams(id, "t"))).toBeNull();
    expect(await claimEmail(env.DB, claimParams(id, "t", minutes(6)))).not.toBeNull();
  });
});

describe("stale ownership", () => {
  it("a stale token cannot send, complete or overwrite a newer attempt", async () => {
    const { id } = await queuedEmail();
    const t0 = new Date();
    const a = await claimEmail(env.DB, claimParams(id, "A", t0));
    expect(a).not.toBeNull();

    // A's lease expires before it started sending: the reconciler releases the email.
    const later = minutes(PROCESSING_LIMITS.leaseMs / 60_000 + 1, t0);
    expect(
      await reconcileStaleClaims(env.DB, { now: later, limit: 10, maxClaims: 10 }),
    ).toMatchObject({
      released: expect.any(Number),
    });
    expect(await status(id)).toBe("queued");

    const b = await claimEmail(env.DB, claimParams(id, "B", later));
    expect(b).not.toBeNull();

    const owner = (token: string) => ({ projectId: DEV_PROJECT_ID, emailId: id, token });
    // The slow worker A wakes up: it may neither start a send nor record an outcome.
    expect(await markSendStarted(env.DB, owner("A"), later)).toBe(false);
    expect(
      await completeAccepted(
        env.DB,
        owner("A"),
        { status: "sent", providerMessageId: "stale" },
        later,
      ),
    ).toBe(false);
    expect(await status(id)).toBe("processing");

    // B proceeds normally.
    expect(await markSendStarted(env.DB, owner("B"), later)).toBe(true);
    expect(
      await completeAccepted(
        env.DB,
        owner("B"),
        { status: "sent", providerMessageId: "pm_b" },
        later,
      ),
    ).toBe(true);
    expect(
      (
        await row<{ provider_message_id: string }>(
          "SELECT provider_message_id FROM emails WHERE id = ?",
          id,
        )
      )?.provider_message_id,
    ).toBe("pm_b");
    expect(await eventTypes(id)).toEqual(["processing", "retry_scheduled", "processing", "sent"]);
  });

  it("refuses to start a send once the lease has expired", async () => {
    const { id } = await queuedEmail();
    const t0 = new Date();
    await claimEmail(env.DB, claimParams(id, "A", t0));
    const expired = minutes(PROCESSING_LIMITS.leaseMs / 60_000 + 1, t0);
    expect(
      await markSendStarted(
        env.DB,
        { projectId: DEV_PROJECT_ID, emailId: id, token: "A" },
        expired,
      ),
    ).toBe(false);
  });
});

describe("provider outcomes", () => {
  it("fails a permanent rejection without retrying", async () => {
    const { id } = await queuedEmail();
    const provider = new FakeProvider(rejectWith("e_validation_error", "permanent"));
    await consume(job(id), { provider });
    expect(provider.calls).toBe(1);
    expect(await status(id)).toBe("failed");
    expect(await eventTypes(id)).toEqual(["processing", "failed"]);
  });

  it("retries a confirmed-retryable rejection through the outbox, bounded, then fails", async () => {
    const { id } = await queuedEmail();
    const provider = new FakeProvider(rejectWith("e_rate_limit_exceeded", "retryable"));
    const retry = { maxSendAttempts: 3, baseDelayMs: 1_000, maxDelayMs: 4_000 };
    let now = new Date();

    for (let attempt = 1; attempt <= 3; attempt++) {
      await consume(job(id), { provider, retry, now: () => now });
      if (attempt < 3) {
        expect(await status(id)).toBe("queued");
        const dispatch = await row<{ status: string; available_at: string; reason: string }>(
          "SELECT status, available_at, reason FROM email_dispatches WHERE email_id = ? AND status = 'pending'",
          id,
        );
        expect(dispatch?.reason).toBe("retry");
        // Not claimable until the backoff has elapsed.
        const early = await consume(job(id), { provider, retry, now: () => now });
        expect(early.acked).toBe(true);
        expect(provider.calls).toBe(attempt);
        now = new Date(new Date(dispatch!.available_at).getTime() + 1);
        await env.DB.prepare("UPDATE email_dispatches SET status = 'dispatched' WHERE email_id = ?")
          .bind(id)
          .run();
      }
    }
    expect(provider.calls).toBe(3);
    expect(await status(id)).toBe("failed");
    expect(await eventTypes(id)).toEqual([
      "processing",
      "retry_scheduled",
      "processing",
      "retry_scheduled",
      "processing",
      "failed",
    ]);
  });

  it("never auto-resends after an unknown provider outcome", async () => {
    const { id } = await queuedEmail();
    const provider = new FakeProvider(async () => {
      throw new Error("socket hang up while sending to recipient@example.com");
    });
    await consume(job(id), { provider });
    expect(await status(id)).toBe("delivery_unknown");
    const stored = await row<{ error_code: string; error_message: string }>(
      "SELECT error_code, error_message FROM email_events e JOIN emails m ON m.id = e.email_id WHERE m.id = ? LIMIT 1",
      id,
    ).catch(() => null);
    void stored;
    // Redelivery, maintenance and a late reconcile all leave it alone.
    await consume(job(id), { provider });
    await reconcileStaleClaims(env.DB, { now: minutes(60), limit: 10, maxClaims: 10 });
    expect(provider.calls).toBe(1);
    expect(await status(id)).toBe("delivery_unknown");
    const email = await row<{ error_message: string }>(
      "SELECT error_message FROM emails WHERE id = ?",
      id,
    );
    expect(email?.error_message).not.toContain("recipient@example.com");
  });

  it("does not reinterpret a persistence failure after provider acceptance as a failure", async () => {
    const { id } = await queuedEmail();
    const { db, failBatches } = flakyDb();
    const provider = new FakeProvider(async () => {
      failBatches.on = true; // storage goes down right as the provider accepts
      return { providerMessageId: "pm_accepted" };
    });
    await consume(job(id), {
      provider,
      successStatus: "sent",
      env: withBindings({ DB: db }),
      persistAttempts: 2,
    });

    expect(provider.calls).toBe(1);
    expect(await status(id)).toBe("processing"); // never `failed`
    expect(await eventTypes(id)).toEqual(["processing"]);

    failBatches.on = false;
    // A redelivered message cannot re-send while the claim is live...
    await consume(job(id), { provider, successStatus: "sent" });
    expect(provider.calls).toBe(1);
    // ...and once the lease expires the outcome is recorded as unknown, not as a failure or a resend.
    const summary = await reconcileStaleClaims(env.DB, {
      now: minutes(30),
      limit: 10,
      maxClaims: 10,
    });
    expect(summary.unknown).toBeGreaterThanOrEqual(1);
    expect(await status(id)).toBe("delivery_unknown");
    await consume(job(id), { provider, successStatus: "sent" });
    expect(provider.calls).toBe(1);
  });

  it("retries a storage failure before sending through the queue without calling the provider", async () => {
    const { id } = await queuedEmail();
    const { db, failBatches } = flakyDb();
    failBatches.on = true;
    const provider = new FakeProvider();
    const result = await consume(job(id), { provider, env: withBindings({ DB: db }) });
    expect(result).toEqual({ acked: false, retried: true });
    expect(provider.calls).toBe(0);
    expect(await status(id)).toBe("queued");
  });
});

describe("interrupted processing", () => {
  it("B: claimed but never started sending -> safely re-queued and sent once", async () => {
    const { id } = await queuedEmail();
    const t0 = new Date();
    await claimEmail(env.DB, claimParams(id, "dead-worker", t0)); // worker dies here
    const later = minutes(PROCESSING_LIMITS.leaseMs / 60_000 + 1, t0);
    const summary = await reconcileStaleClaims(env.DB, { now: later, limit: 10, maxClaims: 10 });
    expect(summary.released).toBeGreaterThanOrEqual(1);
    expect(await status(id)).toBe("queued");

    const provider = new FakeProvider();
    await consume(job(id), { provider, successStatus: "sent", now: () => later });
    expect(provider.calls).toBe(1);
    expect(await status(id)).toBe("sent");
  });

  it("C: died during the provider call -> delivery_unknown, never resent", async () => {
    const { id } = await queuedEmail();
    const t0 = new Date();
    await claimEmail(env.DB, claimParams(id, "dead-worker", t0));
    await markSendStarted(
      env.DB,
      { projectId: DEV_PROJECT_ID, emailId: id, token: "dead-worker" },
      t0,
    );
    const later = minutes(PROCESSING_LIMITS.leaseMs / 60_000 + 1, t0);
    const summary = await reconcileStaleClaims(env.DB, { now: later, limit: 10, maxClaims: 10 });
    expect(summary.unknown).toBeGreaterThanOrEqual(1);
    expect(await status(id)).toBe("delivery_unknown");
    expect(await eventTypes(id)).toEqual(["processing", "delivery_unknown"]);

    const provider = new FakeProvider();
    await consume(job(id), { provider, now: () => later });
    expect(provider.calls).toBe(0);
  });

  it("bounds crash loops: after maxClaims unsent claims the email fails instead of looping", async () => {
    const { id } = await queuedEmail();
    let now = new Date();
    for (let i = 0; i < PROCESSING_LIMITS.maxClaims; i++) {
      expect(await claimEmail(env.DB, claimParams(id, `t${i}`, now))).not.toBeNull();
      now = minutes(PROCESSING_LIMITS.leaseMs / 60_000 + 1, now);
      await reconcileStaleClaims(env.DB, {
        now,
        limit: 10,
        maxClaims: PROCESSING_LIMITS.maxClaims,
      });
    }
    expect(await status(id)).toBe("failed");
    expect(
      (await row<{ error_code: string }>("SELECT error_code FROM emails WHERE id = ?", id))
        ?.error_code,
    ).toBe("processing_attempts_exhausted");
  });

  it("reconciles in bounded batches", async () => {
    const t0 = new Date();
    const ids = await Promise.all(Array.from({ length: 5 }, () => queuedEmail().then((e) => e.id)));
    for (const id of ids) await claimEmail(env.DB, claimParams(id, `t-${id}`, t0));
    const later = minutes(PROCESSING_LIMITS.leaseMs / 60_000 + 1, t0);
    const first = await reconcileStaleClaims(env.DB, { now: later, limit: 2, maxClaims: 10 });
    expect(first.released + first.unknown + first.exhausted).toBe(2);
  });
});
