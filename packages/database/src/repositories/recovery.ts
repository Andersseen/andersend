import { iso, type Stmt } from "./sql";
import { createId } from "../ids";

/**
 * Operator diagnostics and explicit recovery. Everything here is a pure statement builder so the
 * same SQL is used by tests (D1) and by the repository-owned CLI (`wrangler d1 execute`).
 *
 * Reports select IDs, statuses, counters, timestamps and sanitized codes ONLY: never recipients,
 * subjects, bodies, variables, provider message text or API keys.
 */

export interface ReportOptions {
  /** Project slug. Omit for all projects (the CLI requires an explicit choice). */
  projectSlug?: string;
  now: Date;
  limit: number;
}

const PROJECT_FILTER = (col: string) =>
  `(?1 IS NULL OR ${col} = (SELECT id FROM projects WHERE slug = ?1))`;

export type ReportSection =
  | "pending_dispatches"
  | "exhausted_dispatches"
  | "retrying_emails"
  | "stale_claims"
  | "ambiguous_emails"
  | "recent_failures";

export function buildRecoveryReport(o: ReportOptions): Record<ReportSection, Stmt> {
  const slug = o.projectSlug ?? null;
  const now = iso(o.now);
  return {
    pending_dispatches: {
      sql: `SELECT id AS dispatchId, email_id AS emailId, project_id AS projectId, request_id AS requestId,
                   reason, attempts, available_at AS availableAt, last_error_code AS lastErrorCode,
                   CASE WHEN available_at <= ?2 THEN 1 ELSE 0 END AS due
              FROM email_dispatches
             WHERE status = 'pending' AND ${PROJECT_FILTER("project_id")}
             ORDER BY available_at LIMIT ?3`,
      params: [slug, now, o.limit],
    },
    exhausted_dispatches: {
      sql: `SELECT id AS dispatchId, email_id AS emailId, project_id AS projectId, request_id AS requestId,
                   attempts, last_attempt_at AS lastAttemptAt, last_error_code AS lastErrorCode
              FROM email_dispatches
             WHERE status = 'exhausted' AND ${PROJECT_FILTER("project_id")}
             ORDER BY last_attempt_at DESC LIMIT ?2`,
      params: [slug, o.limit],
    },
    retrying_emails: {
      sql: `SELECT id AS emailId, project_id AS projectId, request_id AS requestId, send_attempts AS sendAttempts,
                   claim_count AS claimCount, next_attempt_at AS nextAttemptAt
              FROM emails
             WHERE status = 'queued' AND (send_attempts > 0 OR next_attempt_at IS NOT NULL) AND ${PROJECT_FILTER("project_id")}
             ORDER BY next_attempt_at LIMIT ?2`,
      params: [slug, o.limit],
    },
    stale_claims: {
      sql: `SELECT id AS emailId, project_id AS projectId, request_id AS requestId, claim_count AS claimCount,
                   send_started_at AS sendStartedAt, lease_expires_at AS leaseExpiresAt,
                   CASE WHEN send_started_at IS NULL AND claim_count > 0 THEN 'will_requeue'
                        ELSE 'will_mark_unknown' END AS recovery
              FROM emails
             WHERE status = 'processing' AND (lease_expires_at IS NULL OR lease_expires_at < ?2)
               AND ${PROJECT_FILTER("project_id")}
             ORDER BY lease_expires_at LIMIT ?3`,
      params: [slug, now, o.limit],
    },
    ambiguous_emails: {
      sql: `SELECT id AS emailId, project_id AS projectId, request_id AS requestId, error_code AS errorCode,
                   send_attempts AS sendAttempts, updated_at AS since, sensitive,
                   content_state AS contentState, expires_at AS expiresAt,
                   CASE WHEN content_state = 'stored' AND sensitive = 0
                         AND (expires_at IS NULL OR expires_at > ?2) THEN 1 ELSE 0 END AS resendable
              FROM emails
             WHERE status = 'delivery_unknown' AND ${PROJECT_FILTER("project_id")}
             ORDER BY updated_at LIMIT ?3`,
      params: [slug, now, o.limit],
    },
    recent_failures: {
      sql: `SELECT id AS emailId, project_id AS projectId, request_id AS requestId, error_code AS errorCode,
                   failed_at AS failedAt
              FROM emails
             WHERE status = 'failed' AND ${PROJECT_FILTER("project_id")}
             ORDER BY failed_at DESC LIMIT ?2`,
      params: [slug, o.limit],
    },
  };
}

export type ResolveOutcome = "sent" | "failed" | "resend";

export interface ResolveOptions {
  projectSlug: string;
  emailId: string;
  outcome: ResolveOutcome;
  /** Required for `sent` (from Worker logs / provider dashboard). */
  providerMessageId?: string;
  now: Date;
}

/**
 * Operator resolution of ONE `delivery_unknown` email, scoped to a project and guarded on the
 * status so it can neither touch another project nor override an automatic outcome.
 *  - sent:   the operator confirmed the provider accepted it.
 *  - failed: the operator confirmed it was not sent.
 *  - resend: the operator accepts the duplicate risk; the email is re-queued via the outbox.
 * The last statement's `changes` tells whether the resolution applied.
 */
export function buildResolve(o: ResolveOptions): Stmt[] {
  const at = iso(o.now);
  const guard = `id = ? AND status = 'delivery_unknown'
                 AND project_id = (SELECT id FROM projects WHERE slug = ?)`;
  const gp = [o.emailId, o.projectSlug];
  const event = (type: string, payload: Record<string, unknown>): Stmt => ({
    sql: `INSERT INTO email_events (id, email_id, type, payload, created_at)
          SELECT ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM emails WHERE ${guard})`,
    params: [createId("evt"), o.emailId, type, JSON.stringify(payload), at, ...gp],
  });
  const release = "processing_token = NULL, lease_expires_at = NULL";

  if (o.outcome === "sent") {
    return [
      event("sent", { source: "operator", providerMessageId: o.providerMessageId ?? null }),
      {
        sql: `UPDATE emails SET status = 'sent', sent_at = ?, provider_message_id = ?, error_code = NULL,
                     error_message = NULL, ${release}, updated_at = ? WHERE ${guard}`,
        params: [at, o.providerMessageId ?? null, at, ...gp],
      },
    ];
  }
  if (o.outcome === "failed") {
    return [
      event("failed", { source: "operator", code: "operator_confirmed_not_sent" }),
      {
        sql: `UPDATE emails SET status = 'failed', failed_at = ?, error_code = 'operator_confirmed_not_sent',
                     error_message = 'An operator confirmed that the message was not sent',
                     ${release}, updated_at = ? WHERE ${guard}`,
        params: [at, at, ...gp],
      },
    ];
  }
  // A resend needs the stored content and an unexpired message. Expiry and purge are decided by
  // the guard itself, so a replay of an expired authentication message, or of a message whose
  // content was erased, changes nothing no matter what the operator asked for.
  const resendGuard = `${guard} AND content_state = 'stored' AND sensitive = 0
                       AND (expires_at IS NULL OR expires_at > ?)`;
  const rp = [...gp, at];
  return [
    {
      sql: `INSERT INTO email_events (id, email_id, type, payload, created_at)
            SELECT ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM emails WHERE ${resendGuard})`,
      params: [
        createId("evt"),
        o.emailId,
        "retry_scheduled",
        JSON.stringify({ source: "operator", reason: "operator_resend" }),
        at,
        ...rp,
      ],
    },
    {
      sql: `INSERT INTO email_dispatches
              (id, email_id, project_id, request_id, status, reason, available_at, attempts, created_at)
            SELECT ?, id, project_id, request_id, 'pending', 'operator', ?, 0, ? FROM emails WHERE ${resendGuard}
            ON CONFLICT(email_id) WHERE status = 'pending' DO NOTHING`,
      params: [createId("disp"), at, at, ...rp],
    },
    {
      sql: `UPDATE emails SET status = 'queued', next_attempt_at = NULL, error_code = NULL,
                   error_message = NULL, claim_count = 0, send_attempts = 0, send_started_at = NULL,
                   ${release}, updated_at = ? WHERE ${resendGuard}`,
      params: [at, ...rp],
    },
  ];
}
