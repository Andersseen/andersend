import type { EmailResponse } from "@andersseen/contracts";
import { createId } from "../ids";
import { buildInsertEmail, type InsertEmailParams } from "./emails";
import { allowanceStatement, type AllowanceSpec } from "./allowances";
import { conditionalEvent, iso, prepare, scrubSensitiveStatements } from "./sql";

/**
 * Durable acceptance: the email, its first lifecycle event and the intent to publish its queue job
 * are written in ONE D1 batch (a single SQLite transaction: all three rows or none). A violation
 * of the project-scoped idempotency index rolls the whole batch back and surfaces as a thrown
 * error, which the route resolves by re-reading the winner.
 */
export async function acceptEmail(
  db: D1Database,
  params: InsertEmailParams,
  /**
   * Accepted-email allowances consumed in the SAME transaction: when one is exhausted its CHECK
   * fails and the email, event and outbox row roll back with it (nothing is half-accepted).
   */
  allowances: AllowanceSpec[] = [],
): Promise<{ email: EmailResponse; dispatchId: string }> {
  const { id, now, statement, email } = buildInsertEmail(params);
  const dispatchId = createId("disp");
  const clock = new Date(now);
  await db.batch([
    ...allowances.map((spec) => prepare(db, allowanceStatement(spec, clock))),
    db.prepare(statement.sql).bind(...statement.params),
    db
      .prepare(
        "INSERT INTO email_events (id, email_id, type, payload, created_at) VALUES (?1, ?2, 'queued', NULL, ?3)",
      )
      .bind(createId("evt"), id, now),
    db
      .prepare(
        `INSERT INTO email_dispatches
           (id, email_id, project_id, request_id, status, reason, available_at, attempts, created_at)
         VALUES (?1, ?2, ?3, ?4, 'pending', 'accepted', ?5, 0, ?5)`,
      )
      .bind(dispatchId, id, params.projectId, params.requestId ?? null, now),
  ]);
  return { email, dispatchId };
}

export interface IdempotencyRecord {
  id: string;
  status: string;
  /** `null` for rows created before fingerprints existed. */
  fingerprint: string | null;
}

export async function findIdempotentEmail(
  db: D1Database,
  projectId: string,
  key: string,
): Promise<IdempotencyRecord | null> {
  const row = await db
    .prepare(
      "SELECT id, status, request_fingerprint FROM emails WHERE project_id = ?1 AND idempotency_key = ?2",
    )
    .bind(projectId, key)
    .first<{ id: string; status: string; request_fingerprint: string | null }>();
  return row ? { id: row.id, status: row.status, fingerprint: row.request_fingerprint } : null;
}

export interface DispatchJob {
  id: string;
  emailId: string;
  projectId: string;
  requestId: string | null;
  attempts: number;
}

interface DispatchRow {
  id: string;
  email_id: string;
  project_id: string;
  request_id: string | null;
  attempts: number;
}

const toJob = (row: DispatchRow): DispatchJob => ({
  id: row.id,
  emailId: row.email_id,
  projectId: row.project_id,
  requestId: row.request_id,
  attempts: row.attempts,
});

const DUE_PENDING = `status = 'pending' AND available_at <= ?1 AND (locked_until IS NULL OR locked_until <= ?1)`;

/**
 * Leases up to `limit` due outbox rows to one dispatcher run. A single UPDATE...RETURNING, so
 * concurrent dispatchers (cron overlap, immediate publish racing the cron) never get the same row
 * while its lease is live; an expired lease (crashed dispatcher) makes it claimable again.
 */
export async function leaseDueDispatches(
  db: D1Database,
  p: { now: Date; limit: number; leaseMs: number; token: string },
): Promise<DispatchJob[]> {
  const result = await db
    .prepare(
      `UPDATE email_dispatches SET lock_token = ?2, locked_until = ?3
        WHERE id IN (SELECT id FROM email_dispatches WHERE ${DUE_PENDING}
                      ORDER BY available_at LIMIT ?4)
          AND ${DUE_PENDING}
    RETURNING id, email_id, project_id, request_id, attempts`,
    )
    .bind(iso(p.now), p.token, iso(p.now.getTime() + p.leaseMs), p.limit)
    .all<DispatchRow>();
  return result.results.map(toJob);
}

/** Leases one specific row (the immediate publish right after acceptance). */
export async function leaseDispatch(
  db: D1Database,
  p: { id: string; now: Date; leaseMs: number; token: string },
): Promise<DispatchJob | null> {
  const row = await db
    .prepare(
      `UPDATE email_dispatches SET lock_token = ?2, locked_until = ?3
        WHERE id = ?4 AND ${DUE_PENDING}
    RETURNING id, email_id, project_id, request_id, attempts`,
    )
    .bind(iso(p.now), p.token, iso(p.now.getTime() + p.leaseMs), p.id)
    .first<DispatchRow>();
  return row ? toJob(row) : null;
}

/** Queue publication succeeded. Guarded by the lease token so a stale dispatcher cannot flip it. */
export async function markDispatched(
  db: D1Database,
  p: { id: string; token: string; now: Date },
): Promise<boolean> {
  const result = await db
    .prepare(
      `UPDATE email_dispatches
          SET status = 'dispatched', dispatched_at = ?1, attempts = attempts + 1,
              last_attempt_at = ?1, last_error_code = NULL, lock_token = NULL, locked_until = NULL
        WHERE id = ?2 AND status = 'pending' AND lock_token = ?3`,
    )
    .bind(iso(p.now), p.id, p.token)
    .run();
  return (result.meta.changes ?? 0) > 0;
}

export const DISPATCH_BASE_DELAY_MS = 5_000;
export const DISPATCH_MAX_DELAY_MS = 5 * 60_000;

/** Exponential backoff, capped. Deterministic (no jitter) so tests and operators can predict it. */
export function dispatchBackoffMs(attempts: number): number {
  return Math.min(DISPATCH_MAX_DELAY_MS, DISPATCH_BASE_DELAY_MS * 2 ** attempts);
}

/**
 * Queue publication failed. Reschedules with backoff, or - when `maxAttempts` is reached - marks
 * the intent `exhausted` and fails the email in the same transaction (truthful: nothing was sent).
 */
export async function recordDispatchFailure(
  db: D1Database,
  p: { job: DispatchJob; token: string; now: Date; errorCode: string; maxAttempts: number },
): Promise<"rescheduled" | "exhausted" | "lost"> {
  const at = iso(p.now);
  const attempts = p.job.attempts + 1;
  if (attempts >= p.maxAttempts) {
    const guard = `id = ? AND project_id = ? AND status = 'queued' AND EXISTS (
        SELECT 1 FROM email_dispatches d
         WHERE d.id = ? AND d.status = 'pending' AND d.lock_token = ?)`;
    const params = [p.job.emailId, p.job.projectId, p.job.id, p.token];
    const code = "dispatch_exhausted";
    const message =
      "The email could not be delivered to the processing queue; no send was attempted";
    const results = await db.batch([
      prepare(db, conditionalEvent(p.job.emailId, "failed", { code, message }, at, guard, params)),
      db
        .prepare(
          `UPDATE emails SET status = 'failed', failed_at = ?, error_code = ?, error_message = ?,
                  updated_at = ? WHERE ${guard}`,
        )
        .bind(at, code, message, at, ...params),
      db
        .prepare(
          `UPDATE email_dispatches
              SET status = 'exhausted', attempts = ?, last_attempt_at = ?, last_error_code = ?,
                  lock_token = NULL, locked_until = NULL
            WHERE id = ? AND status = 'pending' AND lock_token = ?`,
        )
        .bind(attempts, at, p.errorCode, p.job.id, p.token),
      ...scrubSensitiveStatements(p.job.emailId, p.job.projectId, at, "sensitive_settled").map(
        (stmt) => prepare(db, stmt),
      ),
    ]);
    return (results[2]?.meta.changes ?? 0) > 0 ? "exhausted" : "lost";
  }
  const result = await db
    .prepare(
      `UPDATE email_dispatches
          SET attempts = ?, last_attempt_at = ?, last_error_code = ?, available_at = ?,
              lock_token = NULL, locked_until = NULL
        WHERE id = ? AND status = 'pending' AND lock_token = ?`,
    )
    .bind(
      attempts,
      at,
      p.errorCode,
      iso(p.now.getTime() + dispatchBackoffMs(attempts)),
      p.job.id,
      p.token,
    )
    .run();
  return (result.meta.changes ?? 0) > 0 ? "rescheduled" : "lost";
}
