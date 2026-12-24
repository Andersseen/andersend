import {
  claimEmail,
  completeAccepted,
  completeExpired,
  completeRejected,
  completeUnknown,
  deferForQuota,
  describeClaimMiss,
  expireQueuedEmail,
  failQueuedEmail,
  markSendStarted,
  scheduleRetry,
  type ProcessingLimits,
} from "@andersseen/database";
import type { EmailProcessingStore } from "@andersseen/email-core";

/**
 * Lease: longer than any realistic provider call (the Worker queue-consumer wall limit is 15 min,
 * but a call slower than the provider timeout is already treated as unknown). A lease only ever
 * matters when a consumer died; a live consumer is protected by its token, not by the clock.
 */
export const PROCESSING_LIMITS: ProcessingLimits = { leaseMs: 5 * 60_000, maxClaims: 10 };

/** D1 implementation of the email-core processing port, scoped to ONE project. */
export function createProcessingStore(
  db: D1Database,
  projectId: string,
  limits: ProcessingLimits = PROCESSING_LIMITS,
  now: () => Date = () => new Date(),
): EmailProcessingStore {
  const owner = (claim: { emailId: string; token: string }) => ({
    projectId,
    emailId: claim.emailId,
    token: claim.token,
  });

  return {
    async claim(job, token) {
      const claimed = await claimEmail(db, {
        projectId,
        emailId: job.emailId,
        token,
        now: now(),
        leaseMs: limits.leaseMs,
        maxClaims: limits.maxClaims,
      });
      if (claimed) {
        return {
          kind: "claimed",
          email: {
            id: claimed.id,
            from: claimed.from,
            to: claimed.to,
            cc: claimed.cc,
            bcc: claimed.bcc,
            replyTo: claimed.replyTo,
            subject: claimed.subject,
            html: claimed.html,
            text: claimed.text,
            sendAttempts: claimed.sendAttempts,
            expiresAt: claimed.expiresAt,
            quotaDeferredSince: claimed.quotaDeferredSince,
          },
        };
      }
      const miss = await describeClaimMiss(db, projectId, job.emailId, now(), limits.maxClaims);
      if (miss.reason === "claims_exhausted") {
        await failQueuedEmail(db, {
          projectId,
          emailId: job.emailId,
          code: "processing_attempts_exhausted",
          message: "Processing was interrupted too many times before any send started",
          now: now(),
        });
      }
      if (miss.reason === "expired") {
        // Past its deadline while still queued: failed (never sent) and its sensitive content erased.
        await expireQueuedEmail(db, { projectId, emailId: job.emailId, now: now() });
      }
      if (miss.reason === "content_unavailable") {
        await failQueuedEmail(db, {
          projectId,
          emailId: job.emailId,
          code: "content_unavailable",
          message: "The message content no longer exists, so nothing can be sent",
          now: now(),
        });
      }
      return {
        kind: "skipped",
        reason: miss.reason,
        status: "status" in miss ? miss.status : undefined,
      };
    },
    markSendStarted: (claim) => markSendStarted(db, owner(claim), now()),
    completeAccepted: (claim, result) => completeAccepted(db, owner(claim), result, now()),
    completeRejected: (claim, error) => completeRejected(db, owner(claim), error, now()),
    scheduleRetry: (claim, retry) =>
      scheduleRetry(db, owner(claim), { ...retry, requestId: null }, now()),
    deferForQuota: (claim, deferral) =>
      deferForQuota(db, owner(claim), { ...deferral, requestId: null }, now()),
    completeUnknown: (claim, reason) => completeUnknown(db, owner(claim), reason, now()),
    completeExpired: (claim) => completeExpired(db, owner(claim), now()),
  };
}
