import { PURGE_CONTENT_SET, SETTLED_STATUSES_SQL, iso, type Stmt } from "./sql";

/**
 * Automated, bounded, idempotent content retention (run from the scheduled maintenance pass).
 *
 * Policy (documented in docs/production-runbook.md):
 *  1. Sensitive content is erased the moment delivery settles (done inside the settling
 *     transaction, see `scrubSensitiveStatements`); `purgeSettledSensitive` is the safety net for
 *     rows settled by an older Worker or an interrupted deploy.
 *  2. Regular content is erased `contentDays` after the message settled.
 *  3. Recipient addresses are erased `recipientDays` after settlement, only once the content is
 *     gone (optional; 0 disables it).
 *  4. Deleting whole records is NOT automated: the row is the idempotency record.
 *
 * Every pass is one D1 batch (a single transaction): [event INSERT ... SELECT, UPDATE] driven by
 * the SAME guarded, LIMITed subquery, so each purged row gets exactly one `content_purged` event,
 * a concurrent run finds nothing left to do, and a message that stopped being eligible between
 * selection and write (re-queued by an operator, claimed) is not touched: the guards are
 * evaluated inside the transaction. Rows are chosen by partial indexes (see migration 0008), so
 * the cost is proportional to the batch, not to the table. Nothing here selects or logs content.
 */

export interface PurgeResult {
  purged: number;
}

const EVENT_FOR_PURGE = (
  reason: string,
  guard: string,
  index: string,
  limitParamIndex: number,
): string => `
  INSERT INTO email_events (id, email_id, type, payload, created_at)
  SELECT 'evt_' || lower(hex(randomblob(16))), id, 'content_purged', json_object('reason', '${reason}'), ?1
    FROM emails WHERE id IN (SELECT id FROM emails INDEXED BY ${index} WHERE ${guard} ORDER BY updated_at LIMIT ?${limitParamIndex})
      AND ${guard}`;

async function runPurge(
  db: D1Database,
  p: {
    now: Date;
    limit: number;
    reason: string;
    guard: string;
    /** Partial index that serves `guard` in `updated_at` order (no table scan, no sort). */
    index: string;
    set: string;
    extra: unknown[];
  },
): Promise<PurgeResult> {
  const at = iso(p.now);
  // ?1 = timestamp, ?2 = limit, ?3.. = guard parameters.
  const params = [at, p.limit, ...p.extra];
  const results = await db.batch([
    db.prepare(EVENT_FOR_PURGE(p.reason, p.guard, p.index, 2)).bind(...params),
    db
      .prepare(
        `UPDATE emails SET ${p.set}
          WHERE id IN (SELECT id FROM emails INDEXED BY ${p.index} WHERE ${p.guard} ORDER BY updated_at LIMIT ?2)
            AND ${p.guard}`,
      )
      .bind(...params),
  ]);
  return { purged: results[1]?.meta.changes ?? 0 };
}

/** Safety net: sensitive rows that are settled but still hold content. */
export function purgeSettledSensitive(
  db: D1Database,
  p: { now: Date; limit: number },
): Promise<PurgeResult> {
  return runPurge(db, {
    ...p,
    reason: "sensitive_settled",
    guard: `sensitive = 1 AND content_state = 'stored' AND status IN ${SETTLED_STATUSES_SQL}`,
    index: "idx_emails_sensitive_stored",
    set: PURGE_CONTENT_SET,
    extra: [],
  });
}

/** Regular (non-sensitive) content, `contentDays` after the message settled. */
export function purgeRetainedContent(
  db: D1Database,
  p: { now: Date; limit: number; contentDays: number },
): Promise<PurgeResult> {
  const cutoff = iso(p.now.getTime() - p.contentDays * 86_400_000);
  return runPurge(db, {
    now: p.now,
    limit: p.limit,
    reason: "retention",
    guard: `content_state = 'stored' AND status IN ${SETTLED_STATUSES_SQL} AND updated_at < ?3`,
    index: "idx_emails_content_retention",
    set: PURGE_CONTENT_SET,
    extra: [cutoff],
  });
}

/** Recipient metadata of messages whose content is already gone, `recipientDays` after settlement. */
export async function purgeRecipients(
  db: D1Database,
  p: { now: Date; limit: number; recipientDays: number },
): Promise<PurgeResult> {
  const cutoff = iso(p.now.getTime() - p.recipientDays * 86_400_000);
  const at = iso(p.now);
  const guard = `content_state = 'purged' AND recipients_purged_at IS NULL AND updated_at < ?3`;
  const result = await db
    .prepare(
      `UPDATE emails
          SET to_addresses = '[]', cc_addresses = '[]', bcc_addresses = '[]', reply_to = NULL,
              recipients_purged_at = ?1
        WHERE id IN (SELECT id FROM emails INDEXED BY idx_emails_recipient_retention WHERE ${guard} ORDER BY updated_at LIMIT ?2)
          AND ${guard}`,
    )
    .bind(at, p.limit, cutoff)
    .run();
  return { purged: result.meta.changes ?? 0 };
}

export interface RetentionPolicy {
  contentDays: number;
  /** 0 disables recipient erasure. */
  recipientDays: number;
}

export interface RetentionReport {
  sensitiveSettledWithContent: number;
  contentPastRetention: number;
  recipientsPastRetention: number;
  expiredQueued: number;
}

/** Read-only counts for the dry-run workflow and for `report` mode. Never selects content. */
export function buildRetentionReport(p: {
  now: Date;
  policy: RetentionPolicy;
  projectSlug?: string;
}): Record<keyof RetentionReport, Stmt> {
  const at = iso(p.now);
  const content = iso(p.now.getTime() - p.policy.contentDays * 86_400_000);
  const recipients = iso(
    p.now.getTime() - (p.policy.recipientDays > 0 ? p.policy.recipientDays : 36_500) * 86_400_000,
  );
  const slug = p.projectSlug ?? null;
  const scope = "(?1 IS NULL OR project_id = (SELECT id FROM projects WHERE slug = ?1))";
  const count = (where: string, ...params: unknown[]): Stmt => ({
    sql: `SELECT COUNT(*) AS n FROM emails WHERE ${scope} AND ${where}`,
    params: [slug, ...params],
  });
  return {
    sensitiveSettledWithContent: count(
      `sensitive = 1 AND content_state = 'stored' AND status IN ${SETTLED_STATUSES_SQL}`,
    ),
    contentPastRetention: count(
      `content_state = 'stored' AND status IN ${SETTLED_STATUSES_SQL} AND updated_at < ?2`,
      content,
    ),
    recipientsPastRetention:
      p.policy.recipientDays > 0
        ? count(
            `content_state = 'purged' AND recipients_purged_at IS NULL AND updated_at < ?2`,
            recipients,
          )
        : { sql: "SELECT 0 AS n WHERE ?1 IS NULL OR ?1 IS NOT NULL", params: [slug] },
    expiredQueued: count(`status = 'queued' AND expires_at IS NOT NULL AND expires_at <= ?2`, at),
  };
}
