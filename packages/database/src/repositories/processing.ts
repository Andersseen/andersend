import type { EmailStatus } from "@andersseen/contracts";
import {
  conditionalDispatch,
  conditionalEvent,
  iso,
  prepare,
  scrubSensitiveStatements,
  type Stmt,
} from "./sql";

/** Code of the failure recorded when a message passes its deadline before any provider acceptance. */
export const MESSAGE_EXPIRED_CODE = "message_expired";
export const MESSAGE_EXPIRED_MESSAGE =
  "The message expired before it could be sent; it was not sent and will not be sent later";

/**
 * Atomic processing claims and ownership-guarded transitions.
 *
 * Every state change below is a single D1 batch (= one SQLite transaction) of
 *   [conditional event INSERT, ..., guarded UPDATE]
 * whose guard is evaluated against the same pre-transition row. A caller that lost a race (stale
 * token, expired lease already reconciled, duplicate delivery) changes nothing and gets `false`.
 */

export interface ProcessingLimits {
  /** How long a claim stays valid before the reconciler may take the email over. */
  leaseMs: number;
  /** Claims after which a still-unsent email is failed instead of re-queued. */
  maxClaims: number;
}

export interface ClaimedEmail {
  id: string;
  projectId: string;
  from: string;
  to: string[];
  cc: string[];
  bcc: string[];
  replyTo: string | null;
  subject: string;
  html: string | null;
  text: string | null;
  requestId: string | null;
  expiresAt: string | null;
  claimCount: number;
  sendAttempts: number;
  /** When the message first had to wait for the provider's daily quota, if it did. */
  quotaDeferredSince: string | null;
}

interface ClaimRow {
  id: string;
  project_id: string;
  from_address: string;
  to_addresses: string;
  cc_addresses: string;
  bcc_addresses: string;
  reply_to: string | null;
  subject: string;
  html: string | null;
  text: string | null;
  request_id: string | null;
  expires_at: string | null;
  claim_count: number;
  send_attempts: number;
  quota_deferred_since: string | null;
}

function parseList(value: string): string[] {
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

export interface ClaimParams {
  projectId: string;
  emailId: string;
  token: string;
  now: Date;
  leaseMs: number;
  maxClaims: number;
}

/**
 * When the message started waiting for the provider's daily quota: its first `quota` intent, or the
 * first one after an operator resend, which starts the message over.
 */
const QUOTA_DEFERRED_SINCE = `(SELECT MIN(q.created_at) FROM email_dispatches q
  WHERE q.email_id = emails.id AND q.reason = 'quota'
    AND q.created_at > COALESCE((SELECT MAX(o.created_at) FROM email_dispatches o
                                  WHERE o.email_id = emails.id AND o.reason = 'operator'), ''))`;

// Expired or purged messages are never claimable: expiry is enforced at the claim itself, not only
// by the maintenance pass, so a delayed queue delivery or retry cannot resurrect a dead message.
const CLAIMABLE_GUARD = `id = ? AND project_id = ? AND status = 'queued'
  AND (next_attempt_at IS NULL OR next_attempt_at <= ?) AND claim_count < ?
  AND content_state = 'stored' AND (expires_at IS NULL OR expires_at > ?)`;

/**
 * Atomically moves ONE `queued`, due email of this project to `processing` and returns it, or
 * `null` when it is not claimable (missing, other project, already claimed, terminal, retry not
 * due, claim budget spent). Of N concurrent callers exactly one gets a row.
 */
export async function claimEmail(db: D1Database, p: ClaimParams): Promise<ClaimedEmail | null> {
  const at = iso(p.now);
  const guard = [p.emailId, p.projectId, at, p.maxClaims, at];
  const [, update] = await db.batch<ClaimRow>([
    prepare(db, conditionalEvent(p.emailId, "processing", null, at, CLAIMABLE_GUARD, guard)),
    db
      .prepare(
        `UPDATE emails
            SET status = 'processing', processing_token = ?, lease_expires_at = ?,
                claim_count = claim_count + 1, send_started_at = NULL, updated_at = ?
          WHERE ${CLAIMABLE_GUARD}
      RETURNING id, project_id, from_address, to_addresses, cc_addresses, bcc_addresses, reply_to,
                subject, html, text, request_id, expires_at, claim_count, send_attempts,
                ${QUOTA_DEFERRED_SINCE} AS quota_deferred_since`,
      )
      .bind(p.token, iso(p.now.getTime() + p.leaseMs), at, ...guard),
  ]);
  const row = update?.results[0];
  if (!row) return null;
  return {
    id: row.id,
    projectId: row.project_id,
    from: row.from_address,
    to: parseList(row.to_addresses),
    cc: parseList(row.cc_addresses),
    bcc: parseList(row.bcc_addresses),
    replyTo: row.reply_to,
    subject: row.subject,
    html: row.html,
    text: row.text,
    requestId: row.request_id,
    expiresAt: row.expires_at,
    claimCount: row.claim_count,
    sendAttempts: row.send_attempts,
    quotaDeferredSince: row.quota_deferred_since,
  };
}

export type ClaimMiss =
  | { reason: "missing" }
  | { reason: "terminal"; status: EmailStatus }
  | { reason: "in_progress"; status: EmailStatus }
  | { reason: "not_due" }
  | { reason: "claims_exhausted" }
  /** Past its deadline: the caller must fail it as `message_expired`, never send it. */
  | { reason: "expired" }
  /** Content already erased: nothing can be sent. */
  | { reason: "content_unavailable" };

/** Explains why `claimEmail` returned null. Diagnostic only; never used to make a decision to send. */
export async function describeClaimMiss(
  db: D1Database,
  projectId: string,
  emailId: string,
  now: Date,
  maxClaims: number,
): Promise<ClaimMiss> {
  const row = await db
    .prepare(
      "SELECT status, next_attempt_at, claim_count, expires_at, content_state FROM emails WHERE id = ? AND project_id = ?",
    )
    .bind(emailId, projectId)
    .first<{
      status: EmailStatus;
      next_attempt_at: string | null;
      claim_count: number;
      expires_at: string | null;
      content_state: string;
    }>();
  if (!row) return { reason: "missing" };
  if (row.status === "queued") {
    if (row.expires_at && row.expires_at <= iso(now)) return { reason: "expired" };
    if (row.content_state !== "stored") return { reason: "content_unavailable" };
    if (row.claim_count >= maxClaims) return { reason: "claims_exhausted" };
    if (row.next_attempt_at && row.next_attempt_at > iso(now)) return { reason: "not_due" };
    return { reason: "in_progress", status: row.status };
  }
  if (row.status === "processing") return { reason: "in_progress", status: row.status };
  return { reason: "terminal", status: row.status };
}

export interface Ownership {
  projectId: string;
  emailId: string;
  /** `null` only for legacy rows claimed by the pre-migration Worker. */
  token: string | null;
}

const OWNED_GUARD = "id = ? AND project_id = ? AND status = 'processing' AND processing_token IS ?";
const ownedParams = (o: Ownership) => [o.emailId, o.projectId, o.token];

/**
 * Runs the guarded statements as one batch; success is the LAST guarded statement's change count.
 * `trailing` statements (sensitive-content scrub) run in the same transaction after it and do not
 * influence the result: they only match a row the guarded UPDATE just settled.
 */
async function runGuarded(
  db: D1Database,
  statements: Stmt[],
  trailing: Stmt[] = [],
): Promise<boolean> {
  const results = await db.batch([...statements, ...trailing].map((s) => prepare(db, s)));
  return (results[statements.length - 1]?.meta.changes ?? 0) > 0;
}

/**
 * Durably records that the provider call is about to start. Must succeed BEFORE the call: it is
 * the evidence that separates "claim expired, nothing was sent" (safe to retry) from "claim
 * expired during a send" (outcome unknown). Fails if the lease already ran out.
 */
export async function markSendStarted(db: D1Database, o: Ownership, now: Date): Promise<boolean> {
  const result = await db
    .prepare(
      `UPDATE emails SET send_started_at = ?, send_attempts = send_attempts + 1, updated_at = ?
        WHERE ${OWNED_GUARD} AND send_started_at IS NULL AND lease_expires_at > ?
          AND content_state = 'stored' AND (expires_at IS NULL OR expires_at > ?)`,
    )
    .bind(iso(now), iso(now), ...ownedParams(o), iso(now), iso(now))
    .run();
  return (result.meta.changes ?? 0) > 0;
}

const RELEASE = "processing_token = NULL, lease_expires_at = NULL";

/** Provider accepted the message. `delivered` is only ever passed for the local mock provider. */
export async function completeAccepted(
  db: D1Database,
  o: Ownership,
  result: { status: "sent" | "delivered"; providerMessageId: string },
  now: Date,
): Promise<boolean> {
  const at = iso(now);
  const column = result.status === "sent" ? "sent_at" : "delivered_at";
  return runGuarded(
    db,
    [
      conditionalEvent(
        o.emailId,
        result.status,
        { providerMessageId: result.providerMessageId },
        at,
        OWNED_GUARD,
        ownedParams(o),
      ),
      {
        sql: `UPDATE emails SET status = ?, provider_message_id = ?, ${column} = ?, error_code = NULL,
                   error_message = NULL, ${RELEASE}, updated_at = ?
             WHERE ${OWNED_GUARD}`,
        params: [result.status, result.providerMessageId, at, at, ...ownedParams(o)],
      },
    ],
    scrubSensitiveStatements(o.emailId, o.projectId, at, "sensitive_settled"),
  );
}

/** The provider (or local policy) definitively did NOT accept the message. */
export async function completeRejected(
  db: D1Database,
  o: Ownership,
  error: { code: string; message: string },
  now: Date,
): Promise<boolean> {
  const at = iso(now);
  return runGuarded(
    db,
    [
      conditionalEvent(o.emailId, "failed", error, at, OWNED_GUARD, ownedParams(o)),
      {
        sql: `UPDATE emails SET status = 'failed', failed_at = ?, error_code = ?, error_message = ?,
                   ${RELEASE}, updated_at = ?
             WHERE ${OWNED_GUARD}`,
        params: [at, error.code, error.message, at, ...ownedParams(o)],
      },
    ],
    scrubSensitiveStatements(o.emailId, o.projectId, at, "sensitive_settled"),
  );
}

/**
 * The message passed its deadline while owned by this claim, before any provider acceptance (the
 * caller checked the deadline before starting a send, or the last provider call was a confirmed
 * rejection that would only have been retried after the deadline). Terminal `failed`.
 */
export async function completeExpired(db: D1Database, o: Ownership, now: Date): Promise<boolean> {
  const at = iso(now);
  return runGuarded(
    db,
    [
      conditionalEvent(
        o.emailId,
        "failed",
        { code: MESSAGE_EXPIRED_CODE },
        at,
        OWNED_GUARD,
        ownedParams(o),
      ),
      {
        sql: `UPDATE emails SET status = 'failed', failed_at = ?, error_code = ?, error_message = ?,
                     ${RELEASE}, updated_at = ?
               WHERE ${OWNED_GUARD}`,
        params: [at, MESSAGE_EXPIRED_CODE, MESSAGE_EXPIRED_MESSAGE, at, ...ownedParams(o)],
      },
    ],
    scrubSensitiveStatements(o.emailId, o.projectId, at, "sensitive_settled"),
  );
}

/**
 * Fails ONE unclaimed `queued` message whose deadline passed. Guarded on status + deadline, so it
 * can neither touch a claimed message nor a message that is still valid. Nothing was sent.
 */
export async function expireQueuedEmail(
  db: D1Database,
  p: { projectId: string; emailId: string; now: Date },
): Promise<boolean> {
  const at = iso(p.now);
  const guard = `id = ? AND project_id = ? AND status = 'queued' AND expires_at IS NOT NULL AND expires_at <= ?`;
  const params = [p.emailId, p.projectId, at];
  return runGuarded(
    db,
    [
      conditionalEvent(p.emailId, "failed", { code: MESSAGE_EXPIRED_CODE }, at, guard, params),
      {
        sql: `UPDATE emails SET status = 'failed', failed_at = ?, error_code = ?, error_message = ?,
                     updated_at = ? WHERE ${guard}`,
        params: [at, MESSAGE_EXPIRED_CODE, MESSAGE_EXPIRED_MESSAGE, at, ...params],
      },
    ],
    scrubSensitiveStatements(p.emailId, p.projectId, at, "sensitive_settled"),
  );
}

/**
 * Maintenance: fails `queued` messages past their deadline (served by `idx_emails_expiring`).
 * Bounded by `limit`; safe to run concurrently (each row is guarded individually).
 */
export async function expireDueEmails(
  db: D1Database,
  p: { now: Date; limit: number },
): Promise<{ expired: number }> {
  const due = await db
    .prepare(
      // INDEXED BY: without table statistics the planner prefers (status, updated_at) plus a sort;
      // the partial index returns exactly the due rows in deadline order.
      `SELECT id, project_id FROM emails INDEXED BY idx_emails_expiring
        WHERE status = 'queued' AND expires_at IS NOT NULL AND expires_at <= ?
        ORDER BY expires_at LIMIT ?`,
    )
    .bind(iso(p.now), p.limit)
    .all<{ id: string; project_id: string }>();
  let expired = 0;
  for (const row of due.results) {
    if (await expireQueuedEmail(db, { projectId: row.project_id, emailId: row.id, now: p.now })) {
      expired++;
    }
  }
  return { expired };
}

/** A confirmed-retryable rejection: back to `queued`, not claimable until `retryAt`, plus an outbox row. */
export async function scheduleRetry(
  db: D1Database,
  o: Ownership,
  retry: { code: string; attempt: number; retryAt: Date; requestId: string | null },
  now: Date,
): Promise<boolean> {
  const at = iso(now);
  const retryAt = iso(retry.retryAt);
  return runGuarded(db, [
    conditionalEvent(
      o.emailId,
      "retry_scheduled",
      { code: retry.code, attempt: retry.attempt, retryAt },
      at,
      OWNED_GUARD,
      ownedParams(o),
    ),
    conditionalDispatch(
      o.emailId,
      o.projectId,
      retry.requestId,
      "retry",
      retryAt,
      at,
      OWNED_GUARD,
      ownedParams(o),
      "reschedule",
    ),
    {
      sql: `UPDATE emails SET status = 'queued', next_attempt_at = ?, ${RELEASE}, updated_at = ?
             WHERE ${OWNED_GUARD}`,
      params: [retryAt, at, ...ownedParams(o)],
    },
  ]);
}

/**
 * The provider's daily quota is spent: back to `queued` until `retryAt`. The claim and the send
 * attempt are given back in the same UPDATE, because a message can wait for many hours and must not
 * run out of either budget by waiting.
 */
export async function deferForQuota(
  db: D1Database,
  o: Ownership,
  deferral: { code: string; retryAt: Date; requestId: string | null },
  now: Date,
): Promise<boolean> {
  const at = iso(now);
  const retryAt = iso(deferral.retryAt);
  return runGuarded(db, [
    conditionalEvent(
      o.emailId,
      "retry_scheduled",
      { code: deferral.code, retryAt },
      at,
      OWNED_GUARD,
      ownedParams(o),
    ),
    conditionalDispatch(
      o.emailId,
      o.projectId,
      deferral.requestId,
      "quota",
      retryAt,
      at,
      OWNED_GUARD,
      ownedParams(o),
      "reschedule",
    ),
    {
      sql: `UPDATE emails SET status = 'queued', next_attempt_at = ?, claim_count = claim_count - 1,
                   send_attempts = send_attempts - 1, ${RELEASE}, updated_at = ?
             WHERE ${OWNED_GUARD}`,
      params: [retryAt, at, ...ownedParams(o)],
    },
  ]);
}

export const DELIVERY_UNKNOWN_CODE = "delivery_outcome_unknown";
export const DELIVERY_UNKNOWN_MESSAGE =
  "The provider call was started but its outcome could not be confirmed. The message may or may not have been sent; it was NOT retried automatically.";

/** Provider outcome is uncertain: never retry automatically, never claim failure. */
export async function completeUnknown(
  db: D1Database,
  o: Ownership,
  reason: { code: string },
  now: Date,
): Promise<boolean> {
  const at = iso(now);
  return runGuarded(
    db,
    [
      conditionalEvent(
        o.emailId,
        "delivery_unknown",
        { code: reason.code },
        at,
        OWNED_GUARD,
        ownedParams(o),
      ),
      {
        sql: `UPDATE emails SET status = 'delivery_unknown', error_code = ?, error_message = ?,
                     ${RELEASE}, updated_at = ?
               WHERE ${OWNED_GUARD}`,
        params: [DELIVERY_UNKNOWN_CODE, DELIVERY_UNKNOWN_MESSAGE, at, ...ownedParams(o)],
      },
    ],
    // An ambiguous sensitive message is never resent: its content has no remaining purpose.
    scrubSensitiveStatements(o.emailId, o.projectId, at, "sensitive_settled"),
  );
}

/** Fails an unclaimable (`queued`) email whose claim budget is spent. Guarded on status + budget. */
export async function failQueuedEmail(
  db: D1Database,
  p: { projectId: string; emailId: string; code: string; message: string; now: Date },
): Promise<boolean> {
  const at = iso(p.now);
  const guard = "id = ? AND project_id = ? AND status = 'queued'";
  const params = [p.emailId, p.projectId];
  return runGuarded(
    db,
    [
      conditionalEvent(
        p.emailId,
        "failed",
        { code: p.code, message: p.message },
        at,
        guard,
        params,
      ),
      {
        sql: `UPDATE emails SET status = 'failed', failed_at = ?, error_code = ?, error_message = ?,
                     updated_at = ? WHERE ${guard}`,
        params: [at, p.code, p.message, at, ...params],
      },
    ],
    scrubSensitiveStatements(p.emailId, p.projectId, at, "sensitive_settled"),
  );
}

export interface ReconcileResult {
  released: number;
  unknown: number;
  exhausted: number;
  /** Claims that expired before any send started AND passed the message deadline: failed, not re-queued. */
  expired: number;
}

interface StaleClaimRow {
  id: string;
  project_id: string;
  processing_token: string | null;
  claim_count: number;
  send_started_at: string | null;
  request_id: string | null;
  expires_at: string | null;
}

/** Legacy `processing` rows without a lease are only touched after this much silence. */
const LEGACY_GRACE_MS = 15 * 60 * 1000;

/**
 * Takes over claims whose lease expired. Bounded by `limit`; safe to run concurrently (every
 * transition is guarded by the observed token, so each email is handled by exactly one run).
 *
 *  - send never started        -> back to `queued` (+ outbox row), or `failed` once claims are spent
 *  - send started / legacy row -> `delivery_unknown`; NEVER re-queued, NEVER marked failed
 */
export async function reconcileStaleClaims(
  db: D1Database,
  p: { now: Date; limit: number; maxClaims: number },
): Promise<ReconcileResult> {
  const at = iso(p.now);
  const stale = await db
    .prepare(
      `SELECT id, project_id, processing_token, claim_count, send_started_at, request_id, expires_at
         FROM emails
        WHERE status = 'processing'
          AND (lease_expires_at < ? OR (lease_expires_at IS NULL AND updated_at < ?))
        ORDER BY updated_at LIMIT ?`,
    )
    .bind(at, iso(p.now.getTime() - LEGACY_GRACE_MS), p.limit)
    .all<StaleClaimRow>();

  const result: ReconcileResult = { released: 0, unknown: 0, exhausted: 0, expired: 0 };
  for (const row of stale.results) {
    const o: Ownership = {
      projectId: row.project_id,
      emailId: row.id,
      token: row.processing_token,
    };
    // claim_count = 0 means the row predates claim tracking: we cannot prove nothing was sent.
    const sendMayHaveStarted = row.send_started_at !== null || row.claim_count === 0;
    if (sendMayHaveStarted) {
      if (await completeUnknown(db, o, { code: "claim_expired_after_send_started" }, p.now)) {
        result.unknown++;
      }
    } else if (row.expires_at !== null && row.expires_at <= at) {
      // No send ever started and the deadline passed: confirmed not sent, and it must stay that way.
      if (await completeExpired(db, o, p.now)) result.expired++;
    } else if (row.claim_count >= p.maxClaims) {
      const exhausted = await runGuarded(
        db,
        [
          conditionalEvent(
            o.emailId,
            "failed",
            { code: "processing_attempts_exhausted", message: "Processing attempts exhausted" },
            at,
            OWNED_GUARD,
            ownedParams(o),
          ),
          {
            sql: `UPDATE emails SET status = 'failed', failed_at = ?, error_code = ?, error_message = ?,
                       ${RELEASE}, updated_at = ? WHERE ${OWNED_GUARD}`,
            params: [
              at,
              "processing_attempts_exhausted",
              "Processing was interrupted too many times before any send started",
              at,
              ...ownedParams(o),
            ],
          },
        ],
        scrubSensitiveStatements(o.emailId, o.projectId, at, "sensitive_settled"),
      );
      if (exhausted) result.exhausted++;
    } else {
      const released = await runGuarded(db, [
        conditionalEvent(
          o.emailId,
          "retry_scheduled",
          { reason: "claim_expired_before_send" },
          at,
          OWNED_GUARD,
          ownedParams(o),
        ),
        conditionalDispatch(
          o.emailId,
          o.projectId,
          row.request_id,
          "claim_released",
          at,
          at,
          OWNED_GUARD,
          ownedParams(o),
          "reschedule",
        ),
        {
          sql: `UPDATE emails SET status = 'queued', next_attempt_at = NULL, ${RELEASE}, updated_at = ?
                 WHERE ${OWNED_GUARD}`,
          params: [at, ...ownedParams(o)],
        },
      ]);
      if (released) result.released++;
    }
  }
  return result;
}

/**
 * Safety net for lost queue messages (publication crash windows, Queues dropping a message after
 * max retries, rows accepted by a pre-outbox Worker): `queued` emails that are due, have no
 * pending outbox row and have not been dispatched recently get a fresh outbox row. After
 * `maxDispatches` rows the email is failed, which is truthful: no send is in progress and none was
 * accepted. Waits for the daily quota (`quota` rows) are not lost messages and do not count.
 */
export async function redispatchStaleQueued(
  db: D1Database,
  p: { now: Date; limit: number; staleAfterMs: number; maxDispatches: number },
): Promise<{ redispatched: number; exhausted: number }> {
  const at = iso(p.now);
  const cutoff = iso(p.now.getTime() - p.staleAfterMs);
  const candidates = await db
    .prepare(
      `SELECT e.id, e.project_id, e.request_id,
              (SELECT COUNT(*) FROM email_dispatches d WHERE d.email_id = e.id AND d.reason <> 'quota') AS dispatch_count
         FROM emails e
        WHERE e.status = 'queued'
          AND (e.expires_at IS NULL OR e.expires_at > ?1)
          AND e.content_state = 'stored'
          AND (e.next_attempt_at IS NULL OR e.next_attempt_at <= ?1)
          AND NOT EXISTS (SELECT 1 FROM email_dispatches d WHERE d.email_id = e.id AND d.status = 'pending')
          AND COALESCE((SELECT MAX(d.dispatched_at) FROM email_dispatches d WHERE d.email_id = e.id),
                       e.created_at) < ?2
        ORDER BY e.created_at LIMIT ?3`,
    )
    .bind(at, cutoff, p.limit)
    .all<{ id: string; project_id: string; request_id: string | null; dispatch_count: number }>();

  let redispatched = 0;
  let exhausted = 0;
  for (const row of candidates.results) {
    const guard = "id = ? AND project_id = ? AND status = 'queued'";
    const params = [row.id, row.project_id];
    if (row.dispatch_count >= p.maxDispatches) {
      const done = await failQueuedEmail(db, {
        projectId: row.project_id,
        emailId: row.id,
        code: "dispatch_exhausted",
        message: "The email could not be delivered to the processing queue; no send was attempted",
        now: p.now,
      });
      if (done) exhausted++;
      continue;
    }
    const stmt = conditionalDispatch(
      row.id,
      row.project_id,
      row.request_id,
      "redispatch",
      at,
      at,
      guard,
      params,
    );
    const res = await db.batch([prepare(db, stmt)]);
    if ((res[0]?.meta.changes ?? 0) > 0) redispatched++;
  }
  return { redispatched, exhausted };
}
