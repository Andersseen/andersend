import { EmailProviderError } from "./errors";
import type { EmailProvider } from "./provider";

export interface EmailJob {
  emailId: string;
  projectId: string;
  /** Request ID of the HTTP call that accepted the email, for log correlation. Optional: older messages lack it. */
  requestId?: string;
}

export interface EmailRecordForProcessing {
  id: string;
  from: string;
  to: string[];
  cc: string[];
  bcc: string[];
  replyTo: string | null;
  subject: string;
  html: string | null;
  text: string | null;
  /** Provider calls already started for this email before the current claim. */
  sendAttempts: number;
  /** The message must never be handed to the provider at or after this ISO instant. */
  expiresAt?: string | null;
  /** When this message first had to wait for the provider's daily quota (ISO), if it did. */
  quotaDeferredSince?: string | null;
}

/** Proof of ownership of one processing attempt. Every write after the claim must present it. */
export interface ProcessingClaim {
  emailId: string;
  token: string;
}

export type ClaimResult =
  | { kind: "claimed"; email: EmailRecordForProcessing }
  | {
      kind: "skipped";
      reason:
        | "missing"
        | "terminal"
        | "in_progress"
        | "not_due"
        | "claims_exhausted"
        | "expired"
        | "content_unavailable";
      status?: string;
    };

/**
 * Persistence port. `apps/api` implements it on D1; email-core stays storage-independent.
 *
 * Contract for implementors: `claim` is atomic (of N concurrent callers at most one gets
 * `claimed`), and every other method is a conditional write that applies ONLY IF the claim token
 * is still the current owner, returning `false` (not throwing) when it is not. Status change and
 * lifecycle event must commit together.
 */
export interface EmailProcessingStore {
  claim(job: EmailJob, token: string): Promise<ClaimResult>;
  /** Durable "provider call is about to start" marker. `false` => do NOT send. */
  markSendStarted(claim: ProcessingClaim): Promise<boolean>;
  completeAccepted(
    claim: ProcessingClaim,
    result: { status: "sent" | "delivered"; providerMessageId: string },
  ): Promise<boolean>;
  completeRejected(
    claim: ProcessingClaim,
    error: { code: string; message: string },
  ): Promise<boolean>;
  scheduleRetry(
    claim: ProcessingClaim,
    retry: { code: string; attempt: number; retryAt: Date },
  ): Promise<boolean>;
  /**
   * The provider's daily quota is spent: back to `queued` until `retryAt`. Waiting is not a failed
   * attempt, so this also gives back the claim and the send attempt that this claim used.
   */
  deferForQuota(
    claim: ProcessingClaim,
    deferral: { code: string; retryAt: Date },
  ): Promise<boolean>;
  completeUnknown(claim: ProcessingClaim, reason: { code: string }): Promise<boolean>;
  /**
   * The message passed its deadline while this claim owned it and was never accepted by the
   * provider: terminal `failed` (`message_expired`). Never used after an ambiguous outcome.
   */
  completeExpired(claim: ProcessingClaim): Promise<boolean>;
}

export interface RetryPolicy {
  /** Total provider calls allowed per email, including the first. */
  maxSendAttempts: number;
  baseDelayMs: number;
  maxDelayMs: number;
}

export const DEFAULT_RETRY_POLICY: RetryPolicy = {
  maxSendAttempts: 3,
  baseDelayMs: 30_000,
  maxDelayMs: 15 * 60_000,
};

export function retryDelayMs(policy: RetryPolicy, attempt: number): number {
  return Math.min(policy.maxDelayMs, policy.baseDelayMs * 2 ** (attempt - 1));
}

/** Waiting for the provider's daily quota: one try every hour, for two days at most. */
export const QUOTA_DEFERRAL = { intervalMs: 60 * 60_000, maxWaitMs: 48 * 60 * 60_000 };

export interface ProcessEmailJobOptions {
  provider: EmailProvider;
  store: EmailProcessingStore;
  /** `delivered` for the mock provider (mock mode marks emails delivered directly), `sent` for real providers pending an async delivery webhook. */
  successStatus: "sent" | "delivered";
  retry?: RetryPolicy;
  /** Provider calls slower than this are treated as an UNKNOWN outcome (they are not cancelled). */
  providerTimeoutMs?: number;
  /** Bounded immediate re-attempts of the outcome write after the provider call returned. */
  persistAttempts?: number;
  now?: () => Date;
  newToken?: () => string;
}

export type ProcessEmailJobOutcome =
  | { outcome: "skipped_missing" }
  | { outcome: "skipped_already_processed"; status: string }
  | { outcome: "skipped_in_progress" }
  | { outcome: "skipped_not_due" }
  | { outcome: "claims_exhausted" }
  /** The message passed its deadline: it was failed (never sent) and will never be sent later. */
  | { outcome: "expired" }
  /** The message content no longer exists (erased): nothing can be sent. */
  | { outcome: "content_unavailable" }
  /** The claim was lost (lease reconciled) before the provider was called: nothing was sent. */
  | { outcome: "lost_claim_before_send" }
  | { outcome: "succeeded"; status: "sent" | "delivered"; providerMessageId: string }
  | { outcome: "failed"; code: string; message: string }
  | { outcome: "retry_scheduled"; code: string; attempt: number; retryAt: Date }
  /** The daily quota is spent: nothing was sent and the message waits until `retryAt`. */
  | { outcome: "quota_deferred"; code: string; retryAt: Date }
  | { outcome: "delivery_unknown"; code: string }
  /** The provider call finished but a newer owner/reconciler already changed the email. */
  | { outcome: "stale_claim"; providerOutcome: "accepted" | "rejected" | "unknown" }
  /**
   * The provider outcome could not be written (storage failure). The email keeps its claim; the
   * reconciler will mark it `delivery_unknown` once the lease expires. NEVER reinterpreted as a
   * provider failure and NEVER resent.
   */
  | {
      outcome: "persistence_failed";
      providerOutcome: "accepted" | "rejected" | "unknown";
      providerMessageId?: string;
    };

class ProviderTimeoutError extends Error {}

async function callProvider(
  provider: EmailProvider,
  email: EmailRecordForProcessing,
  timeoutMs: number | undefined,
) {
  const call = provider.send({
    from: email.from,
    to: email.to,
    cc: email.cc,
    bcc: email.bcc,
    replyTo: email.replyTo,
    subject: email.subject,
    html: email.html ?? "",
    text: email.text ?? "",
  });
  if (!timeoutMs) return call;
  call.catch(() => undefined); // a late rejection after the timeout must not become unhandled
  let cancel: () => void = () => undefined;
  const timeout = new Promise<never>((_, reject) => {
    const handle = setTimeout(() => reject(new ProviderTimeoutError()), timeoutMs);
    cancel = () => clearTimeout(handle);
  });
  try {
    return await Promise.race([call, timeout]);
  } finally {
    cancel();
  }
}

/**
 * Claims the email, performs AT MOST ONE provider call, and records the outcome.
 *
 * Guarantees (see openspec/changes/archive/2026-12-24-queue-reliability):
 *  - only the holder of an atomic claim may send; duplicate/concurrent deliveries no-op;
 *  - "send started" is persisted before the provider is called;
 *  - provider execution and outcome persistence are separate steps: a storage failure after a
 *    successful provider call is never turned into a provider rejection;
 *  - only provider errors classified `retryable` (bounded, backed off) or `quota` (hourly, bounded
 *    by `QUOTA_DEFERRAL`) are retried automatically, and never past the message deadline;
 *    `unknown` outcomes end in `delivery_unknown` and are never resent automatically.
 */
export async function processEmailJob(
  job: EmailJob,
  options: ProcessEmailJobOptions,
): Promise<ProcessEmailJobOutcome> {
  const { store } = options;
  const now = options.now ?? (() => new Date());
  const policy = options.retry ?? DEFAULT_RETRY_POLICY;
  const persistAttempts = Math.max(1, options.persistAttempts ?? 3);
  const token = (options.newToken ?? (() => crypto.randomUUID()))();

  const claimed = await store.claim(job, token);
  if (claimed.kind === "skipped") {
    switch (claimed.reason) {
      case "missing":
        return { outcome: "skipped_missing" };
      case "terminal":
        return { outcome: "skipped_already_processed", status: claimed.status ?? "unknown" };
      case "in_progress":
        return { outcome: "skipped_in_progress" };
      case "not_due":
        return { outcome: "skipped_not_due" };
      case "claims_exhausted":
        return { outcome: "claims_exhausted" };
      case "expired":
        return { outcome: "expired" };
      case "content_unavailable":
        return { outcome: "content_unavailable" };
    }
  }

  const { email } = claimed;
  const claim: ProcessingClaim = { emailId: email.id, token };

  const expiresAtMs = email.expiresAt ? Date.parse(email.expiresAt) : null;
  const expiredAt = (instant: number) => expiresAtMs !== null && instant >= expiresAtMs;

  /** Fails the claimed message as expired. `null` = storage failed; the reconciler will settle it. */
  async function expire(): Promise<ProcessEmailJobOutcome> {
    try {
      return (await store.completeExpired(claim))
        ? { outcome: "expired" }
        : { outcome: "lost_claim_before_send" };
    } catch {
      return { outcome: "lost_claim_before_send" };
    }
  }

  // Deadline check BEFORE the send marker and the provider call: an expired message is never sent,
  // however long it sat in the queue or however many deliveries/retries preceded this claim.
  if (expiredAt(now().getTime())) return expire();

  // Any exception up to here happened BEFORE a send was started: safe for the queue to retry.
  if (!(await store.markSendStarted(claim))) {
    // The store also refuses to start a send for an expired message (authoritative, same clock).
    if (expiredAt(now().getTime())) return expire();
    return { outcome: "lost_claim_before_send" };
  }

  /** Bounded re-attempts of one outcome write; resolves `null` when storage keeps failing. */
  async function persist(write: () => Promise<boolean>): Promise<boolean | null> {
    for (let attempt = 1; attempt <= persistAttempts; attempt++) {
      try {
        return await write();
      } catch {
        // Retry the write only. The provider is never called again from here.
      }
    }
    return null;
  }

  let providerError: EmailProviderError | null = null;
  let providerMessageId: string | null = null;
  try {
    providerMessageId = (await callProvider(options.provider, email, options.providerTimeoutMs))
      .providerMessageId;
  } catch (error) {
    providerError =
      error instanceof EmailProviderError
        ? error
        : new EmailProviderError(
            error instanceof ProviderTimeoutError ? "provider_timeout" : "unknown_provider_error",
            // Raw messages from unknown exceptions can contain recipients or internals.
            "Unexpected provider error",
            "unknown",
          );
  }

  if (providerMessageId !== null) {
    const result = { status: options.successStatus, providerMessageId } as const;
    const applied = await persist(() => store.completeAccepted(claim, result));
    if (applied === null) {
      return { outcome: "persistence_failed", providerOutcome: "accepted", providerMessageId };
    }
    if (!applied) return { outcome: "stale_claim", providerOutcome: "accepted" };
    return { outcome: "succeeded", ...result };
  }

  const error = providerError!;
  if (error.classification === "unknown") {
    const applied = await persist(() => store.completeUnknown(claim, { code: error.code }));
    if (applied === null) return { outcome: "persistence_failed", providerOutcome: "unknown" };
    if (!applied) return { outcome: "stale_claim", providerOutcome: "unknown" };
    return { outcome: "delivery_unknown", code: error.code };
  }

  /** Rejected, and the next try could only run past the deadline: `failed` (expired), not queued. */
  async function expireRejected(): Promise<ProcessEmailJobOutcome> {
    const applied = await persist(() => store.completeExpired(claim));
    if (applied === null) return { outcome: "persistence_failed", providerOutcome: "rejected" };
    if (!applied) return { outcome: "stale_claim", providerOutcome: "rejected" };
    return { outcome: "expired" };
  }

  let quotaDeadline = false;
  if (error.classification === "quota") {
    const at = now().getTime();
    const retryAt = new Date(at + QUOTA_DEFERRAL.intervalMs);
    const since = email.quotaDeferredSince ? Date.parse(email.quotaDeferredSince) : at;
    // The deadline has not passed yet: what stops this message is the quota, so that is the reason kept.
    quotaDeadline = expiredAt(retryAt.getTime());
    if (!quotaDeadline && retryAt.getTime() <= since + QUOTA_DEFERRAL.maxWaitMs) {
      const applied = await persist(() =>
        store.deferForQuota(claim, { code: error.code, retryAt }),
      );
      if (applied === null) return { outcome: "persistence_failed", providerOutcome: "rejected" };
      if (!applied) return { outcome: "stale_claim", providerOutcome: "rejected" };
      return { outcome: "quota_deferred", code: error.code, retryAt };
    }
  }

  const attempt = email.sendAttempts + 1;
  if (error.classification === "retryable" && attempt < policy.maxSendAttempts) {
    const retryAt = new Date(now().getTime() + retryDelayMs(policy, attempt));
    // A retry that could only run after the deadline will never run: the provider confirmed it did
    // NOT accept the previous attempt, so the truthful terminal state is `failed` (expired).
    if (expiredAt(retryAt.getTime())) return expireRejected();
    const applied = await persist(() =>
      store.scheduleRetry(claim, { code: error.code, attempt, retryAt }),
    );
    if (applied === null) return { outcome: "persistence_failed", providerOutcome: "rejected" };
    if (!applied) return { outcome: "stale_claim", providerOutcome: "rejected" };
    return { outcome: "retry_scheduled", code: error.code, attempt, retryAt };
  }

  // permanent, configuration, or no retries or waiting time left: the provider did not accept the message.
  const failure = {
    code: error.code,
    message:
      error.classification === "retryable"
        ? `${error.message} (gave up after ${attempt} attempts)`
        : quotaDeadline
          ? `${error.message}, and the message expires before the next try`
          : error.message,
  };
  const applied = await persist(() => store.completeRejected(claim, failure));
  if (applied === null) return { outcome: "persistence_failed", providerOutcome: "rejected" };
  if (!applied) return { outcome: "stale_claim", providerOutcome: "rejected" };
  return { outcome: "failed", ...failure };
}
