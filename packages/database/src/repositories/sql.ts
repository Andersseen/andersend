import { createId } from "../ids";

/** A parameterised SQL statement. Builders return these so the same SQL can run via D1 or the CLI. */
export interface Stmt {
  sql: string;
  params: unknown[];
}

export function prepare(db: D1Database, stmt: Stmt): D1PreparedStatement {
  return db.prepare(stmt.sql).bind(...stmt.params);
}

export function iso(date: Date | number): string {
  return new Date(date).toISOString();
}

/**
 * Appends a lifecycle event only if `guardSql` (a `SELECT 1 FROM emails WHERE ...` body) matches.
 * Batched BEFORE the guarded UPDATE so both see the same pre-transition state; because a D1
 * batch is one transaction, the event and the status change commit together or not at all and a
 * lost race produces neither.
 */
export function conditionalEvent(
  emailId: string,
  type: string,
  payload: Record<string, unknown> | null,
  at: string,
  guardSql: string,
  guardParams: unknown[],
): Stmt {
  return {
    sql: `INSERT INTO email_events (id, email_id, type, payload, created_at)
          SELECT ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM emails WHERE ${guardSql})`,
    params: [
      createId("evt"),
      emailId,
      type,
      payload ? JSON.stringify(payload) : null,
      at,
      ...guardParams,
    ],
  };
}

export type DispatchReason = "accepted" | "retry" | "claim_released" | "redispatch" | "operator";

/**
 * Outbox row for an email, conditional on `guardSql`. At most one pending row per email exists
 * (partial unique index): `onConflict: "reschedule"` moves it, `"keep"` leaves the existing one.
 */
export function conditionalDispatch(
  emailId: string,
  projectId: string,
  requestId: string | null,
  reason: DispatchReason,
  availableAt: string,
  at: string,
  guardSql: string,
  guardParams: unknown[],
  onConflict: "keep" | "reschedule" = "keep",
): Stmt {
  return {
    sql: `INSERT INTO email_dispatches
            (id, email_id, project_id, request_id, status, reason, available_at, attempts, created_at)
          SELECT ?, ?, ?, ?, 'pending', ?, ?, 0, ? WHERE EXISTS (SELECT 1 FROM emails WHERE ${guardSql})
          ON CONFLICT(email_id) WHERE status = 'pending' DO ${
            onConflict === "reschedule"
              ? "UPDATE SET available_at = excluded.available_at, reason = excluded.reason, lock_token = NULL, locked_until = NULL"
              : "NOTHING"
          }`,
    params: [
      createId("disp"),
      emailId,
      projectId,
      requestId,
      reason,
      availableAt,
      at,
      ...guardParams,
    ],
  };
}
