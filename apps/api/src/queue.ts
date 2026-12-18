import { processEmailJob } from "@andersseen/email-core";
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
export async function handleQueueBatch(
  batch: MessageBatch<unknown>,
  env: Env,
  _ctx: ExecutionContext,
): Promise<void> {
  const config = resolveEmailConfig(env);
  let provider;
  if (config.valid) {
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
  const successStatus = successStatusFor(env);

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
    const store = createProcessingStore(env.DB, job.projectId);
    const startedAt = Date.now();
    const context = {
      requestId: job.requestId,
      projectId: job.projectId,
      emailId: job.emailId,
      queueMessageId: message.id,
      attempt: message.attempts,
    };

    try {
      const outcome = await processEmailJob(job, { provider, store, successStatus });
      const failed = outcome.outcome === "failed";
      console.log(
        JSON.stringify({
          level: failed ? "error" : "info",
          message: "Processed email job",
          ...context,
          outcome: outcome.outcome,
          ...(outcome.outcome === "succeeded"
            ? { status: outcome.status, providerMessageId: outcome.providerMessageId }
            : {}),
          ...(failed ? { errorCode: outcome.code } : {}),
          durationMs: Date.now() - startedAt,
        }),
      );
      message.ack();
    } catch (error) {
      console.error(
        JSON.stringify({
          level: "error",
          message: "Unexpected error processing email job, will retry",
          ...context,
          // Name only: exception messages from D1/provider code may carry personal data.
          errorName: error instanceof Error ? error.name : "UnknownError",
          durationMs: Date.now() - startedAt,
        }),
      );
      message.retry();
    }
  }
}
