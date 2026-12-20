import {
  buildRetentionReport,
  expireDueEmails,
  leaseDispatch,
  purgeExpiredAllowances,
  leaseDueDispatches,
  markDispatched,
  purgeRecipients,
  purgeRetainedContent,
  purgeSettledSensitive,
  reconcileStaleClaims,
  recordDispatchFailure,
  redispatchStaleQueued,
  type DispatchJob,
} from "@andersseen/database";
import type { EmailJob } from "@andersseen/email-core";
import { PROCESSING_LIMITS } from "./processing-store";
import { resolveRetentionConfig } from "./retention-config";
import { safeErrorName } from "./safe-log";

/** Bounds for every maintenance pass: one cron run never does unbounded work. */
export const DISPATCH_LIMITS = {
  batchSize: 25,
  leaseMs: 60_000,
  /** Failed publications before an intent is exhausted and its (never-sent) email failed. */
  maxAttempts: 8,
  /** A `queued` email with no recent dispatch is re-published after this long. */
  staleQueuedAfterMs: 10 * 60_000,
  /** Outbox rows per email before it is failed as `dispatch_exhausted`. */
  maxDispatchesPerEmail: 5,
};

export interface DispatchSummary {
  published: number;
  rescheduled: number;
  exhausted: number;
}

/**
 * Publishes one leased outbox row. A crash between `send` and `markDispatched` leaves the row
 * pending; it is published again after the lease expires. That duplicate is expected and harmless:
 * the consumer's atomic claim makes a second message for the same email a no-op.
 */
async function publish(
  env: Env,
  job: DispatchJob,
  token: string,
  now: Date,
  summary: DispatchSummary,
): Promise<void> {
  const body: EmailJob = {
    emailId: job.emailId,
    projectId: job.projectId,
    ...(job.requestId ? { requestId: job.requestId } : {}),
  };
  try {
    await env.EMAIL_QUEUE.send(body);
  } catch (error) {
    const result = await recordDispatchFailure(env.DB, {
      job,
      token,
      now,
      errorCode: "queue_send_failed",
      maxAttempts: DISPATCH_LIMITS.maxAttempts,
    });
    if (result === "exhausted") summary.exhausted++;
    else summary.rescheduled++;
    console.error(
      JSON.stringify({
        level: "error",
        message: "Queue publication failed; dispatch intent retained",
        dispatchId: job.id,
        emailId: job.emailId,
        projectId: job.projectId,
        requestId: job.requestId ?? undefined,
        outcome: result,
        errorName: error instanceof Error ? error.name : "UnknownError",
      }),
    );
    return;
  }
  if (await markDispatched(env.DB, { id: job.id, token, now })) summary.published++;
}

/** Immediate publish right after durable acceptance. Never throws: the intent is already safe. */
export async function dispatchAccepted(
  env: Env,
  dispatchId: string,
  now: Date = new Date(),
): Promise<DispatchSummary> {
  const summary: DispatchSummary = { published: 0, rescheduled: 0, exhausted: 0 };
  try {
    const token = crypto.randomUUID();
    const job = await leaseDispatch(env.DB, {
      id: dispatchId,
      now,
      leaseMs: DISPATCH_LIMITS.leaseMs,
      token,
    });
    if (job) await publish(env, job, token, now, summary);
  } catch (error) {
    // The cron pass will pick the intent up; nothing else to do here.
    console.error(
      JSON.stringify({
        level: "error",
        message: "Immediate dispatch failed; the scheduled dispatcher will retry",
        dispatchId,
        errorName: error instanceof Error ? error.name : "UnknownError",
      }),
    );
  }
  return summary;
}

export async function runDispatcher(env: Env, now: Date = new Date()): Promise<DispatchSummary> {
  const summary: DispatchSummary = { published: 0, rescheduled: 0, exhausted: 0 };
  const token = crypto.randomUUID();
  const jobs = await leaseDueDispatches(env.DB, {
    now,
    limit: DISPATCH_LIMITS.batchSize,
    leaseMs: DISPATCH_LIMITS.leaseMs,
    token,
  });
  for (const job of jobs) await publish(env, job, token, now, summary);
  return summary;
}

export interface RetentionSummary {
  mode: "enforce" | "report";
  /** Rows whose content was erased this pass (enforce mode). */
  purgedSensitive: number;
  purgedContent: number;
  purgedRecipients: number;
  /** Rows currently eligible (report mode, sampled every 15 minutes). */
  eligible?: Record<string, number>;
  failed: boolean;
}

/**
 * Bounded retention pass. Counts and mode only: never message identifiers' content, subjects or
 * addresses. Each category is independent, idempotent and uses atomic, state-guarded statements
 * (see packages/database `retention.ts`), so overlapping cron runs and in-flight processing are safe.
 */
export async function runRetention(env: Env, now: Date): Promise<RetentionSummary> {
  const config = resolveRetentionConfig(env);
  const summary: RetentionSummary = {
    mode: config.mode,
    purgedSensitive: 0,
    purgedContent: 0,
    purgedRecipients: 0,
    failed: false,
  };
  try {
    if (config.mode === "report") {
      // Counting is read-only; sample it rarely so a quiet minute costs nothing.
      if (now.getUTCMinutes() % 15 === 0) {
        const report = buildRetentionReport({
          now,
          policy: { contentDays: config.contentDays, recipientDays: config.recipientDays },
        });
        const eligible: Record<string, number> = {};
        for (const [name, stmt] of Object.entries(report)) {
          const row = await env.DB.prepare(stmt.sql)
            .bind(...stmt.params)
            .first<{ n: number }>();
          eligible[name] = row?.n ?? 0;
        }
        summary.eligible = eligible;
      }
      return summary;
    }
    summary.purgedSensitive = (
      await purgeSettledSensitive(env.DB, { now, limit: config.batchSize })
    ).purged;
    summary.purgedContent = (
      await purgeRetainedContent(env.DB, {
        now,
        limit: config.batchSize,
        contentDays: config.contentDays,
      })
    ).purged;
    if (config.recipientDays > 0) {
      summary.purgedRecipients = (
        await purgeRecipients(env.DB, {
          now,
          limit: config.batchSize,
          recipientDays: config.recipientDays,
        })
      ).purged;
    }
  } catch (error) {
    summary.failed = true;
    console.error(
      JSON.stringify({
        level: "error",
        message: "Retention pass failed; will retry on the next run",
        errorName: safeErrorName(error),
      }),
    );
  }
  return summary;
}

export interface MaintenanceSummary {
  claims: Awaited<ReturnType<typeof reconcileStaleClaims>>;
  expired: Awaited<ReturnType<typeof expireDueEmails>>;
  redispatch: Awaited<ReturnType<typeof redispatchStaleQueued>>;
  dispatch: DispatchSummary;
  retention: RetentionSummary;
  /** Expired sending-limit counter rows deleted this pass (bounded; failure is non-fatal). */
  allowancesPurged: number;
}

/**
 * Scheduled pass: reconcile stale claims, fail expired queued messages, re-arm lost queued emails,
 * drain the outbox, then apply content retention. Expiry runs BEFORE re-dispatch so a dead message
 * is never re-published.
 */
export async function runMaintenance(
  env: Env,
  now: Date = new Date(),
): Promise<MaintenanceSummary> {
  const claims = await reconcileStaleClaims(env.DB, {
    now,
    limit: DISPATCH_LIMITS.batchSize,
    maxClaims: PROCESSING_LIMITS.maxClaims,
  });
  // A failure here must not stop re-arming and publishing: log a sanitized name and carry on.
  const expired = await expireDueEmails(env.DB, { now, limit: DISPATCH_LIMITS.batchSize }).catch(
    (error: unknown) => {
      console.error(
        JSON.stringify({
          level: "error",
          message: "Expiry pass failed; will retry on the next run",
          errorName: safeErrorName(error),
        }),
      );
      return { expired: 0 };
    },
  );
  const redispatch = await redispatchStaleQueued(env.DB, {
    now,
    limit: DISPATCH_LIMITS.batchSize,
    staleAfterMs: DISPATCH_LIMITS.staleQueuedAfterMs,
    maxDispatches: DISPATCH_LIMITS.maxDispatchesPerEmail,
  });
  const dispatch = await runDispatcher(env, now);
  const retention = await runRetention(env, now);
  const allowancesPurged = await purgeExpiredAllowances(env.DB, {
    now,
    limit: DISPATCH_LIMITS.batchSize * 4,
  }).then(
    (r) => r.purged,
    (error: unknown) => {
      console.error(
        JSON.stringify({
          level: "error",
          message: "Counter cleanup failed; will retry on the next run",
          errorName: safeErrorName(error),
        }),
      );
      return 0;
    },
  );
  const summary = { claims, expired, redispatch, dispatch, retention, allowancesPurged };
  console.log(JSON.stringify({ level: "info", message: "Maintenance pass", ...summary }));
  return summary;
}
