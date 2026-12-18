import {
  leaseDispatch,
  leaseDueDispatches,
  markDispatched,
  reconcileStaleClaims,
  recordDispatchFailure,
  redispatchStaleQueued,
  type DispatchJob,
} from "@andersseen/database";
import type { EmailJob } from "@andersseen/email-core";
import { PROCESSING_LIMITS } from "./processing-store";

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

export interface MaintenanceSummary {
  claims: Awaited<ReturnType<typeof reconcileStaleClaims>>;
  redispatch: Awaited<ReturnType<typeof redispatchStaleQueued>>;
  dispatch: DispatchSummary;
}

/** Scheduled pass: reconcile stale claims, re-arm lost queued emails, then drain the outbox. */
export async function runMaintenance(
  env: Env,
  now: Date = new Date(),
): Promise<MaintenanceSummary> {
  const claims = await reconcileStaleClaims(env.DB, {
    now,
    limit: DISPATCH_LIMITS.batchSize,
    maxClaims: PROCESSING_LIMITS.maxClaims,
  });
  const redispatch = await redispatchStaleQueued(env.DB, {
    now,
    limit: DISPATCH_LIMITS.batchSize,
    staleAfterMs: DISPATCH_LIMITS.staleQueuedAfterMs,
    maxDispatches: DISPATCH_LIMITS.maxDispatchesPerEmail,
  });
  const dispatch = await runDispatcher(env, now);
  const summary = { claims, redispatch, dispatch };
  console.log(JSON.stringify({ level: "info", message: "Maintenance pass", ...summary }));
  return summary;
}
