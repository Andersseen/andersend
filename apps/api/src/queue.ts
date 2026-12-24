import {
  processEmailJob,
  type EmailProvider,
  type ProcessEmailJobOutcome,
  type RetryPolicy,
} from "@andersseen/email-core";
import type { ProcessingLimits } from "@andersseen/database";
import { z } from "zod";
import { resolveEmailConfig } from "./lib/config";
import { createProcessingStore } from "./lib/processing-store";
import {
  MisconfiguredEmailProvider,
  createEmailProvider,
  successStatusFor,
} from "./lib/provider-factory";

const emailJobSchema = z.object({
  emailId: z.string(),
  projectId: z.string(),
  requestId: z.string().optional(),
});

/**
 * Structured, secret-free logging: only IDs, outcome, sanitized provider code and duration.
 * Never recipients, subjects, bodies, or raw provider/exception messages.
 */
/** Test seams: production passes none and gets env-derived defaults. */
export interface QueueDeps {
  provider?: EmailProvider;
  retry?: RetryPolicy;
  now?: () => Date;
  providerTimeoutMs?: number;
  persistAttempts?: number;
  limits?: ProcessingLimits;
  successStatus?: "sent" | "delivered";
}

const DEFAULT_PROVIDER_TIMEOUT_MS = 25_000;

export async function handleQueueBatch(
  batch: MessageBatch<unknown>,
  env: Env,
  _ctx: ExecutionContext,
  deps: QueueDeps = {},
): Promise<void> {
  const config = resolveEmailConfig(env);
  let provider: EmailProvider;
  if (deps.provider) {
    provider = deps.provider;
  } else if (config.valid) {
    provider = createEmailProvider(env);
  } else {
    // Do not fall back to the mock and do not lose emails silently: every job in this batch is
    // marked `failed` with `provider_misconfigured` so the failure is visible and queryable.
    console.error(
      JSON.stringify({
        level: "error",
        message: "Email configuration invalid; failing jobs without sending",
        issues: config.issues,
      }),
    );
    provider = new MisconfiguredEmailProvider();
  }
  const successStatus = deps.successStatus ?? successStatusFor(env);

  for (const message of batch.messages) {
    const parsed = emailJobSchema.safeParse(message.body);
    if (!parsed.success) {
      console.error(
        JSON.stringify({
          level: "error",
          message: "Dropping malformed email queue message",
          queueMessageId: message.id,
        }),
      );
      message.ack();
      continue;
    }

    const job = parsed.data;
    const store = createProcessingStore(env.DB, job.projectId, deps.limits, deps.now);
    const startedAt = Date.now();
    const context = {
      requestId: job.requestId,
      projectId: job.projectId,
      emailId: job.emailId,
      queueMessageId: message.id,
      attempt: message.attempts,
    };

    try {
      const outcome = await processEmailJob(job, {
        provider,
        store,
        successStatus,
        retry: deps.retry,
        now: deps.now,
        persistAttempts: deps.persistAttempts,
        providerTimeoutMs: deps.providerTimeoutMs ?? DEFAULT_PROVIDER_TIMEOUT_MS,
      });
      logOutcome(context, outcome, Date.now() - startedAt);
      // Every outcome is final for THIS message, including the ambiguous ones: retries of
      // provider-rejected sends are re-published through the outbox (durable, delayed, counted),
      // never through message.retry(), so queue-level and application-level retries cannot stack.
      message.ack();
    } catch (error) {
      // Reached only for storage failures BEFORE a provider call was started (claim or the
      // send-started marker): nothing was sent, so a delayed queue retry is safe. If the queue
      // gives up after max_retries the reconciler re-publishes the still-`queued` email.
      console.error(
        JSON.stringify({
          level: "error",
          message: "Storage error before sending, will retry",
          ...context,
          // Name only: exception messages from D1/provider code may carry personal data.
          errorName: error instanceof Error ? error.name : "UnknownError",
          durationMs: Date.now() - startedAt,
        }),
      );
      message.retry({ delaySeconds: Math.min(300, 15 * 2 ** Math.max(0, message.attempts - 1)) });
    }
  }
}

function logOutcome(
  context: Record<string, unknown>,
  outcome: ProcessEmailJobOutcome,
  durationMs: number,
) {
  const bad = ["failed", "delivery_unknown", "persistence_failed", "stale_claim", "expired"];
  console.log(
    JSON.stringify({
      level: bad.includes(outcome.outcome) ? "error" : "info",
      message: "Processed email job",
      ...context,
      outcome: outcome.outcome,
      ...(outcome.outcome === "succeeded"
        ? { status: outcome.status, providerMessageId: outcome.providerMessageId }
        : {}),
      ...(outcome.outcome === "persistence_failed" && outcome.providerMessageId
        ? { providerMessageId: outcome.providerMessageId }
        : {}),
      ...(outcome.outcome === "failed" ||
      outcome.outcome === "delivery_unknown" ||
      outcome.outcome === "retry_scheduled" ||
      outcome.outcome === "quota_deferred"
        ? { errorCode: outcome.code }
        : {}),
      ...(outcome.outcome === "retry_scheduled"
        ? { attempt: outcome.attempt, retryAt: outcome.retryAt.toISOString() }
        : {}),
      ...(outcome.outcome === "quota_deferred" ? { retryAt: outcome.retryAt.toISOString() } : {}),
      durationMs,
    }),
  );
}
