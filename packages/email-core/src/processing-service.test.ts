import { describe, expect, it } from "vitest";
import { EmailProviderError, type ProviderErrorClass } from "./errors";
import { MockEmailProvider } from "./providers/mock-provider";
import type { EmailProvider, RenderedEmail } from "./provider";
import {
  DEFAULT_RETRY_POLICY,
  processEmailJob,
  retryDelayMs,
  type ClaimResult,
  type EmailJob,
  type EmailProcessingStore,
  type ProcessEmailJobOptions,
  type ProcessingClaim,
} from "./processing-service";

type Status = "queued" | "processing" | "sent" | "delivered" | "failed" | "delivery_unknown";

/** In-memory store with the same ownership semantics the D1 implementation provides. */
class InMemoryStore implements EmailProcessingStore {
  status: Status = "queued";
  token: string | null = null;
  sendStarted = false;
  sendAttempts = 0;
  events: string[] = [];
  retryAt: Date | null = null;
  /** Deadline given to the claimed email (ISO), when a test needs one. */
  expiresAt: string | null = null;
  quotaDeferredSince: string | null = null;
  /** Fault injection: make the named write throw (simulated storage outage). */
  failWrites = new Set<string>();
  /** Fault injection: runs right before the provider call finishes (e.g. a reconciler takeover). */
  constructor(status: Status = "queued") {
    this.status = status;
  }

  private guard(name: string) {
    if (this.failWrites.has(name)) throw new Error(`storage down: ${name}`);
  }
  private owned(claim: ProcessingClaim) {
    return this.status === "processing" && this.token === claim.token;
  }

  async claim(job: EmailJob, token: string): Promise<ClaimResult> {
    if (job.emailId !== "email_1") return { kind: "skipped", reason: "missing" };
    if (this.status !== "queued") {
      return {
        kind: "skipped",
        reason: this.status === "processing" ? "in_progress" : "terminal",
        status: this.status,
      };
    }
    this.status = "processing";
    this.token = token;
    this.sendStarted = false;
    this.events.push("processing");
    return {
      kind: "claimed",
      email: {
        id: "email_1",
        from: "a@x.dev",
        to: ["user@example.com"],
        cc: [],
        bcc: [],
        replyTo: null,
        subject: "s",
        html: "<p>h</p>",
        text: "t",
        sendAttempts: this.sendAttempts,
        expiresAt: this.expiresAt,
        quotaDeferredSince: this.quotaDeferredSince,
      },
    };
  }
  async markSendStarted(claim: ProcessingClaim) {
    this.guard("markSendStarted");
    if (!this.owned(claim)) return false;
    this.sendStarted = true;
    this.sendAttempts++;
    return true;
  }
  async completeAccepted(claim: ProcessingClaim, r: { status: "sent" | "delivered" }) {
    this.guard("completeAccepted");
    if (!this.owned(claim)) return false;
    this.status = r.status;
    this.token = null;
    this.events.push(r.status);
    return true;
  }
  async completeRejected(claim: ProcessingClaim) {
    this.guard("completeRejected");
    if (!this.owned(claim)) return false;
    this.status = "failed";
    this.token = null;
    this.events.push("failed");
    return true;
  }
  async scheduleRetry(claim: ProcessingClaim, retry: { retryAt: Date }) {
    this.guard("scheduleRetry");
    if (!this.owned(claim)) return false;
    this.status = "queued";
    this.token = null;
    this.retryAt = retry.retryAt;
    this.events.push("retry_scheduled");
    return true;
  }
  async deferForQuota(claim: ProcessingClaim, deferral: { retryAt: Date }) {
    this.guard("deferForQuota");
    if (!this.owned(claim)) return false;
    this.status = "queued";
    this.token = null;
    this.sendAttempts--;
    this.retryAt = deferral.retryAt;
    this.events.push("retry_scheduled:quota");
    return true;
  }
  async completeExpired(claim: ProcessingClaim) {
    this.guard("completeExpired");
    if (!this.owned(claim)) return false;
    this.status = "failed";
    this.token = null;
    this.events.push("failed:message_expired");
    return true;
  }
  async completeUnknown(claim: ProcessingClaim) {
    this.guard("completeUnknown");
    if (!this.owned(claim)) return false;
    this.status = "delivery_unknown";
    this.token = null;
    this.events.push("delivery_unknown");
    return true;
  }
}

class CountingProvider implements EmailProvider {
  calls = 0;
  constructor(private readonly behaviour: () => Promise<{ providerMessageId: string }>) {}
  async send(_message: RenderedEmail) {
    this.calls++;
    return this.behaviour();
  }
}
const accepts = () => new CountingProvider(async () => ({ providerMessageId: "pm_1" }));
const rejects = (classification: ProviderErrorClass, code = "E_TEST") =>
  new CountingProvider(async () => {
    throw new EmailProviderError(code, "fixed message", classification);
  });

const job: EmailJob = { emailId: "email_1", projectId: "proj_1" };
const run = (
  store: InMemoryStore,
  provider: EmailProvider,
  extra: Partial<ProcessEmailJobOptions> = {},
) => processEmailJob(job, { provider, store, successStatus: "sent", ...extra });

describe("processEmailJob", () => {
  it("processes a queued email through to delivered in mock mode", async () => {
    const store = new InMemoryStore();
    const outcome = await run(store, new MockEmailProvider(), { successStatus: "delivered" });
    expect(outcome).toMatchObject({ outcome: "succeeded", status: "delivered" });
    expect(store.events).toEqual(["processing", "delivered"]);
  });

  it("records sent (provider acceptance) for real providers", async () => {
    const store = new InMemoryStore();
    expect(await run(store, accepts())).toMatchObject({ outcome: "succeeded", status: "sent" });
    expect(store.status).toBe("sent");
  });

  it("sends exactly once when the same job is delivered concurrently", async () => {
    const store = new InMemoryStore();
    const provider = accepts();
    const outcomes = await Promise.all([
      run(store, provider),
      run(store, provider),
      run(store, provider),
    ]);
    expect(provider.calls).toBe(1);
    expect(outcomes.filter((o) => o.outcome === "succeeded")).toHaveLength(1);
    expect(outcomes.filter((o) => o.outcome === "skipped_in_progress")).toHaveLength(2);
  });

  it("is a no-op for duplicate deliveries after completion", async () => {
    const store = new InMemoryStore();
    const provider = accepts();
    await run(store, provider);
    expect(await run(store, provider)).toEqual({
      outcome: "skipped_already_processed",
      status: "sent",
    });
    expect(provider.calls).toBe(1);
    expect(store.events).toEqual(["processing", "sent"]);
  });

  it("skips a missing email", async () => {
    const outcome = await processEmailJob(
      { emailId: "nope", projectId: "p" },
      { provider: accepts(), store: new InMemoryStore(), successStatus: "sent" },
    );
    expect(outcome).toEqual({ outcome: "skipped_missing" });
  });

  it("does not call the provider when the send-started marker cannot be recorded", async () => {
    const store = new InMemoryStore();
    store.markSendStarted = async () => false; // claim lost to a reconciler
    const provider = accepts();
    expect(await run(store, provider)).toEqual({ outcome: "lost_claim_before_send" });
    expect(provider.calls).toBe(0);
  });

  it("propagates a storage failure before sending without calling the provider", async () => {
    const store = new InMemoryStore();
    store.failWrites.add("markSendStarted");
    const provider = accepts();
    await expect(run(store, provider)).rejects.toThrow();
    expect(provider.calls).toBe(0);
  });

  it("marks a permanent rejection failed without retrying", async () => {
    const store = new InMemoryStore();
    const provider = rejects("permanent");
    expect(await run(store, provider)).toMatchObject({ outcome: "failed", code: "E_TEST" });
    expect(store.status).toBe("failed");
    expect(provider.calls).toBe(1);
  });

  it("fails configuration errors instead of retrying them", async () => {
    const store = new InMemoryStore();
    expect(await run(store, rejects("configuration"))).toMatchObject({ outcome: "failed" });
    expect(store.status).toBe("failed");
  });

  it("schedules a bounded, backed-off retry for a confirmed retryable rejection", async () => {
    const store = new InMemoryStore();
    const now = new Date("2026-01-01T00:00:00Z");
    const outcome = await run(store, rejects("retryable"), { now: () => now });
    expect(outcome).toMatchObject({ outcome: "retry_scheduled", attempt: 1 });
    expect(store.status).toBe("queued");
    expect(store.retryAt?.getTime()).toBe(now.getTime() + DEFAULT_RETRY_POLICY.baseDelayMs);
  });

  it("gives up with a failure once retry attempts are exhausted", async () => {
    const store = new InMemoryStore();
    const provider = rejects("retryable", "E_RATE_LIMIT_EXCEEDED");
    const results: string[] = [];
    for (let i = 0; i < DEFAULT_RETRY_POLICY.maxSendAttempts; i++) {
      results.push((await run(store, provider)).outcome);
    }
    expect(results).toEqual(["retry_scheduled", "retry_scheduled", "failed"]);
    expect(provider.calls).toBe(DEFAULT_RETRY_POLICY.maxSendAttempts);
    expect(store.status).toBe("failed");
  });

  it("backs off exponentially up to a cap", () => {
    const policy = { maxSendAttempts: 9, baseDelayMs: 1000, maxDelayMs: 5000 };
    expect([1, 2, 3, 4, 5].map((a) => retryDelayMs(policy, a))).toEqual([
      1000, 2000, 4000, 5000, 5000,
    ]);
  });

  it("never retries or fails an unknown provider outcome: delivery_unknown", async () => {
    for (const provider of [
      rejects("unknown", "cloudflare_send_failed"),
      new CountingProvider(async () => {
        throw new Error("socket hang up for user@example.com");
      }),
    ]) {
      const store = new InMemoryStore();
      const outcome = await run(store, provider);
      expect(outcome.outcome).toBe("delivery_unknown");
      expect(store.status).toBe("delivery_unknown");
      expect(provider.calls).toBe(1);
      expect(JSON.stringify(outcome)).not.toContain("user@example.com");
      // a redelivered message cannot resend it
      expect(await run(store, provider)).toMatchObject({ outcome: "skipped_already_processed" });
      expect(provider.calls).toBe(1);
    }
  });

  it("treats a provider timeout as an unknown outcome", async () => {
    const store = new InMemoryStore();
    const provider = new CountingProvider(() => new Promise(() => undefined));
    const outcome = await run(store, provider, { providerTimeoutMs: 5 });
    expect(outcome).toEqual({ outcome: "delivery_unknown", code: "provider_timeout" });
  });

  it("does not turn a persistence failure after provider acceptance into a failed email", async () => {
    const store = new InMemoryStore();
    store.failWrites.add("completeAccepted");
    const provider = accepts();
    const outcome = await run(store, provider, { persistAttempts: 3 });
    expect(outcome).toEqual({
      outcome: "persistence_failed",
      providerOutcome: "accepted",
      providerMessageId: "pm_1",
    });
    // Never recorded as failed, never resent: it stays claimed for the reconciler.
    expect(store.status).toBe("processing");
    expect(store.events).not.toContain("failed");
    expect(provider.calls).toBe(1);
  });

  it("re-attempts only the outcome write, then succeeds if storage recovers", async () => {
    const store = new InMemoryStore();
    let failures = 2;
    const original = store.completeAccepted.bind(store);
    store.completeAccepted = async (claim, result) => {
      if (failures-- > 0) throw new Error("transient");
      return original(claim, result);
    };
    const provider = accepts();
    expect(await run(store, provider, { persistAttempts: 3 })).toMatchObject({
      outcome: "succeeded",
    });
    expect(provider.calls).toBe(1);
  });

  it("reports a stale claim when another owner took over during the provider call", async () => {
    const store = new InMemoryStore();
    const provider = new CountingProvider(async () => {
      store.token = "someone-else"; // reconciler re-claimed while we were calling the provider
      return { providerMessageId: "pm_1" };
    });
    expect(await run(store, provider)).toEqual({
      outcome: "stale_claim",
      providerOutcome: "accepted",
    });
    expect(store.status).toBe("processing");
    expect(store.events).toEqual(["processing"]);
  });
});

describe("processEmailJob daily quota", () => {
  const HOUR = 60 * 60_000;
  const start = Date.parse("2026-01-01T00:00:00Z");
  const quota = () => rejects("quota", "e_daily_limit_exceeded");
  const at = (ms: number) => ({ now: () => new Date(ms) });

  it("tries again one hour later instead of failing", async () => {
    const store = new InMemoryStore();
    expect(await run(store, quota(), at(start))).toEqual({
      outcome: "quota_deferred",
      code: "e_daily_limit_exceeded",
      retryAt: new Date(start + HOUR),
    });
    expect(store.status).toBe("queued");
    expect(store.retryAt?.getTime()).toBe(start + HOUR);
  });

  it("does not depend on how many ordinary attempts are left", async () => {
    const store = new InMemoryStore();
    store.sendAttempts = DEFAULT_RETRY_POLICY.maxSendAttempts - 1;
    expect((await run(store, quota(), at(start))).outcome).toBe("quota_deferred");
  });

  it("gives up 48 hours after the first deferral", async () => {
    const store = new InMemoryStore();
    store.quotaDeferredSince = new Date(start).toISOString();
    expect((await run(store, quota(), at(start + 47 * HOUR))).outcome).toBe("quota_deferred");
    const last = await run(store, quota(), at(start + 47 * HOUR + 1));
    expect(last).toMatchObject({ outcome: "failed", code: "e_daily_limit_exceeded" });
    expect(store.status).toBe("failed");
  });

  it("never waits past the message deadline, and says that the quota was the reason", async () => {
    const store = new InMemoryStore();
    store.expiresAt = new Date(start + HOUR).toISOString();
    const outcome = await run(store, quota(), at(start));
    expect(outcome).toMatchObject({ outcome: "failed", code: "e_daily_limit_exceeded" });
    expect((outcome as { message: string }).message).toContain("expires before the next try");
    expect(store.status).toBe("failed");
    expect(store.retryAt).toBeNull();
  });

  it("reports a lost claim or a storage failure without calling the provider again", async () => {
    const store = new InMemoryStore();
    store.failWrites.add("deferForQuota");
    const provider = quota();
    expect(await run(store, provider, at(start))).toEqual({
      outcome: "persistence_failed",
      providerOutcome: "rejected",
    });
    expect(provider.calls).toBe(1);
  });
});

describe("processEmailJob message expiry", () => {
  const at = (iso: string) => ({ now: () => new Date(iso) });

  it("never calls the provider for an already expired message and fails it as expired", async () => {
    const store = new InMemoryStore();
    store.expiresAt = "2026-01-01T00:10:00.000Z";
    const provider = accepts();

    const outcome = await run(store, provider, at("2026-01-01T00:10:00.000Z"));

    expect(outcome).toEqual({ outcome: "expired" });
    expect(provider.calls).toBe(0);
    expect(store.sendStarted).toBe(false);
    expect(store.status).toBe("failed");
    expect(store.events).toEqual(["processing", "failed:message_expired"]);
  });

  it("sends a message that has not expired yet", async () => {
    const store = new InMemoryStore();
    store.expiresAt = "2026-01-01T00:10:00.000Z";
    const provider = accepts();

    const outcome = await run(store, provider, at("2026-01-01T00:09:59.999Z"));

    expect(outcome.outcome).toBe("succeeded");
    expect(provider.calls).toBe(1);
  });

  it("does not schedule a retry that could only run after the deadline", async () => {
    const store = new InMemoryStore();
    // The first retry is 30s away (DEFAULT_RETRY_POLICY); the deadline is 10s away.
    store.expiresAt = "2026-01-01T00:00:10.000Z";
    const provider = rejects("retryable", "E_RATE_LIMIT_EXCEEDED");

    const outcome = await run(store, provider, at("2026-01-01T00:00:00.000Z"));

    expect(outcome).toEqual({ outcome: "expired" });
    expect(provider.calls).toBe(1);
    expect(store.status).toBe("failed");
    expect(store.retryAt).toBeNull();
  });

  it("still schedules a retry when it fits before the deadline", async () => {
    const store = new InMemoryStore();
    store.expiresAt = "2026-01-01T01:00:00.000Z";

    const outcome = await run(store, rejects("retryable"), at("2026-01-01T00:00:00.000Z"));

    expect(outcome.outcome).toBe("retry_scheduled");
    expect(store.status).toBe("queued");
  });

  it("an ambiguous provider outcome stays delivery_unknown even past the deadline (never failed)", async () => {
    const store = new InMemoryStore();
    store.expiresAt = "2026-01-01T00:00:10.000Z";
    let clock = new Date("2026-01-01T00:00:00.000Z");
    const provider = new CountingProvider(async () => {
      clock = new Date("2026-01-01T00:05:00.000Z"); // the call itself outlived the deadline
      throw new EmailProviderError("E_X", "fixed", "unknown");
    });

    const outcome = await run(store, provider, { now: () => clock });

    expect(outcome.outcome).toBe("delivery_unknown");
    expect(store.status).toBe("delivery_unknown");
    expect(provider.calls).toBe(1);
  });

  it("reports the store-level expiry skip without calling the provider", async () => {
    const store = new InMemoryStore();
    store.claim = async () => ({ kind: "skipped", reason: "expired" });
    const provider = accepts();

    expect(await run(store, provider)).toEqual({ outcome: "expired" });
    expect(provider.calls).toBe(0);
  });
});
