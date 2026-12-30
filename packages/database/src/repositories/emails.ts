import type {
  EmailContentResponse,
  EmailListQuery,
  EmailResponse,
  EmailStatus,
  EmailStatusResponse,
} from "@andersseen/contracts";
import { createId } from "../ids";
import { mapEmailContentRow, mapEmailRow, mapEmailStatusRow } from "../mappers";
import type { EmailContentRow, EmailRow } from "../rows";

/**
 * Columns for every operational read. Body, template variables and the idempotency key are NOT
 * selectable here, and the subject of a sensitive or purged message is nulled by the database
 * itself, so no code path built on this list can return them.
 */
export const SELECT_EMAIL_COLUMNS = `
  emails.id, emails.project_id, emails.provider_message_id,
  emails.from_address, emails.to_addresses, emails.cc_addresses, emails.bcc_addresses,
  emails.reply_to,
  CASE WHEN emails.sensitive = 1 OR emails.content_state = 'purged' THEN NULL ELSE emails.subject END AS subject,
  emails.template_id, templates.slug AS template_slug,
  emails.status, emails.sensitive, emails.content_state, emails.expires_at, emails.error_code,
  emails.error_message, emails.queued_at, emails.sent_at, emails.delivered_at,
  emails.failed_at, emails.created_at, emails.updated_at,
  (SELECT json_group_array(json_object('field', field, 'position', position, 'result', result,
                                       'code', code, 'at', occurred_at, 'total', recipient_total))
     FROM (SELECT * FROM email_deliveries WHERE email_id = emails.id
            ORDER BY CASE field WHEN 'to' THEN 0 WHEN 'cc' THEN 1 ELSE 2 END, position)) AS deliveries
`;

export const FROM_EMAILS = "FROM emails LEFT JOIN templates ON templates.id = emails.template_id";

export interface InsertEmailParams {
  id?: string;
  projectId: string;
  idempotencyKey?: string | null;
  from: string;
  to: string[];
  cc?: string[];
  bcc?: string[];
  replyTo?: string | null;
  subject: string;
  templateId?: string | null;
  templateSlug?: string | null;
  variables?: Record<string, unknown> | null;
  html: string | null;
  text: string | null;
  /** Correlation id of the accepting HTTP request. */
  requestId?: string | null;
  /** Keyed fingerprint of the logical request (see apps/api `lib/idempotency.ts`). */
  requestFingerprint?: string | null;
  /** Consumer-declared sensitive message: no variables are persisted, content is erased once settled. */
  sensitive?: boolean;
  /** The message must never reach the provider at or after this ISO instant. */
  expiresAt?: string | null;
}

/** Builds the INSERT and the matching API response without executing anything. */
export function buildInsertEmail(params: InsertEmailParams): {
  id: string;
  now: string;
  statement: { sql: string; params: unknown[] };
  email: EmailResponse;
} {
  const id = params.id ?? createId("email");
  const now = new Date().toISOString();

  const statement = {
    sql: `INSERT INTO emails (
         id, project_id, idempotency_key, from_address, to_addresses, cc_addresses,
         bcc_addresses, reply_to, subject, template_id, variables, html, text,
         status, queued_at, created_at, updated_at, request_id, request_fingerprint, sensitive, expires_at
       ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, 'queued', ?14, ?14, ?14, ?15, ?16, ?17, ?18)`,
    params: [
      id,
      params.projectId,
      params.idempotencyKey ?? null,
      params.from,
      JSON.stringify(params.to),
      JSON.stringify(params.cc ?? []),
      JSON.stringify(params.bcc ?? []),
      params.replyTo ?? null,
      params.subject,
      params.templateId ?? null,
      // Sensitive messages never persist their variables (codes live there); the rendered body is
      // all delivery needs, and it is erased once delivery settles.
      params.variables && !params.sensitive ? JSON.stringify(params.variables) : null,
      params.html,
      params.text,
      now,
      params.requestId ?? null,
      params.requestFingerprint ?? null,
      params.sensitive ? 1 : 0,
      params.expiresAt ?? null,
    ],
  };

  const sensitive = params.sensitive === true;
  const email: EmailResponse = {
    id,
    projectId: params.projectId,
    providerMessageId: null,
    from: params.from,
    to: params.to,
    cc: params.cc ?? [],
    bcc: params.bcc ?? [],
    replyTo: params.replyTo ?? null,
    subject: sensitive ? null : params.subject,
    templateId: params.templateId ?? null,
    templateSlug: params.templateSlug ?? null,
    status: "queued",
    sensitive,
    contentState: sensitive ? "sensitive" : "stored",
    expiresAt: params.expiresAt ?? null,
    errorCode: null,
    errorMessage: null,
    queuedAt: now,
    sentAt: null,
    deliveredAt: null,
    failedAt: null,
    delivery: null,
    createdAt: now,
    updatedAt: now,
  };

  return { id, now, statement, email };
}

export async function insertEmail(
  db: D1Database,
  params: InsertEmailParams,
): Promise<EmailResponse> {
  const { statement, email } = buildInsertEmail(params);
  await db
    .prepare(statement.sql)
    .bind(...statement.params)
    .run();
  return email;
}

export async function getEmailById(
  db: D1Database,
  projectId: string,
  id: string,
): Promise<EmailResponse | null> {
  const row = await db
    .prepare(
      `SELECT ${SELECT_EMAIL_COLUMNS} ${FROM_EMAILS} WHERE emails.project_id = ?1 AND emails.id = ?2`,
    )
    .bind(projectId, id)
    .first<EmailRow>();
  return row ? mapEmailRow(row) : null;
}

/** Sanitized lifecycle projection for `emails:status`: no recipients, subject or content. */
export async function getEmailStatusById(
  db: D1Database,
  projectId: string,
  id: string,
): Promise<EmailStatusResponse | null> {
  const row = await db
    .prepare(
      `SELECT ${SELECT_EMAIL_COLUMNS} ${FROM_EMAILS} WHERE emails.project_id = ?1 AND emails.id = ?2`,
    )
    .bind(projectId, id)
    .first<EmailRow>();
  return row ? mapEmailStatusRow(row) : null;
}

/**
 * Stored content of ONE message. Sensitive and purged content is filtered inside SQL, so the
 * values never leave the database for such rows regardless of what the caller is authorized to do.
 */
export async function getEmailContentById(
  db: D1Database,
  projectId: string,
  id: string,
): Promise<EmailContentResponse | null> {
  const row = await db
    .prepare(
      `SELECT id, sensitive, content_state,
              CASE WHEN sensitive = 0 AND content_state = 'stored' THEN subject END AS subject,
              CASE WHEN sensitive = 0 AND content_state = 'stored' THEN html END AS html,
              CASE WHEN sensitive = 0 AND content_state = 'stored' THEN text END AS text,
              CASE WHEN sensitive = 0 AND content_state = 'stored' THEN variables END AS variables,
              CASE WHEN sensitive = 0 THEN idempotency_key END AS idempotency_key
         FROM emails WHERE project_id = ?1 AND id = ?2`,
    )
    .bind(projectId, id)
    .first<EmailContentRow>();
  return row ? mapEmailContentRow(row) : null;
}

export interface ListEmailsResult {
  data: EmailResponse[];
  total: number;
}

export async function listEmails(
  db: D1Database,
  projectId: string,
  query: EmailListQuery,
): Promise<ListEmailsResult> {
  const conditions: string[] = ["emails.project_id = ?1"];
  const params: unknown[] = [projectId];
  let idx = 2;

  if (query.status) {
    conditions.push(`emails.status = ?${idx}`);
    params.push(query.status);
    idx++;
  }
  if (query.template) {
    conditions.push(`templates.slug = ?${idx}`);
    params.push(query.template);
    idx++;
  }
  if (query.to) {
    conditions.push(`emails.to_addresses LIKE ?${idx}`);
    params.push(`%${query.to}%`);
    idx++;
  }
  if (query.q) {
    // Subjects of sensitive/purged messages are never searchable: a LIKE match would be an oracle
    // for content the API refuses to return.
    conditions.push(
      `((emails.sensitive = 0 AND emails.content_state = 'stored' AND emails.subject LIKE ?${idx}) OR emails.to_addresses LIKE ?${idx})`,
    );
    params.push(`%${query.q}%`);
    idx++;
  }

  const whereClause = `WHERE ${conditions.join(" AND ")}`;

  const countRow = await db
    .prepare(`SELECT COUNT(*) AS count ${FROM_EMAILS} ${whereClause}`)
    .bind(...params)
    .first<{ count: number }>();
  const total = countRow?.count ?? 0;

  const limitIdx = idx;
  params.push(query.pageSize);
  idx++;
  const offsetIdx = idx;
  params.push((query.page - 1) * query.pageSize);

  const result = await db
    .prepare(
      `SELECT ${SELECT_EMAIL_COLUMNS} ${FROM_EMAILS} ${whereClause}
       ORDER BY emails.created_at DESC
       LIMIT ?${limitIdx} OFFSET ?${offsetIdx}`,
    )
    .bind(...params)
    .all<EmailRow>();

  return { data: result.results.map(mapEmailRow), total };
}

export interface EmailStatusUpdate {
  status: EmailStatus;
  providerMessageId?: string | null;
  errorCode?: string | null;
  errorMessage?: string | null;
  timestamp?: string;
}

const STATUS_TIMESTAMP_COLUMN: Partial<Record<EmailStatus, string>> = {
  queued: "queued_at",
  sent: "sent_at",
  delivered: "delivered_at",
  failed: "failed_at",
};

export async function updateEmailStatus(
  db: D1Database,
  id: string,
  update: EmailStatusUpdate,
): Promise<void> {
  const timestamp = update.timestamp ?? new Date().toISOString();
  const column = STATUS_TIMESTAMP_COLUMN[update.status];

  const sets = ["status = ?1", "updated_at = ?2"];
  const params: unknown[] = [update.status, timestamp];
  let idx = 3;

  if (column) {
    sets.push(`${column} = ?${idx}`);
    params.push(timestamp);
    idx++;
  }
  if (update.providerMessageId !== undefined) {
    sets.push(`provider_message_id = ?${idx}`);
    params.push(update.providerMessageId);
    idx++;
  }
  if (update.errorCode !== undefined) {
    sets.push(`error_code = ?${idx}`);
    params.push(update.errorCode);
    idx++;
  }
  if (update.errorMessage !== undefined) {
    sets.push(`error_message = ?${idx}`);
    params.push(update.errorMessage);
    idx++;
  }

  params.push(id);
  await db
    .prepare(`UPDATE emails SET ${sets.join(", ")} WHERE id = ?${idx}`)
    .bind(...params)
    .run();
}
