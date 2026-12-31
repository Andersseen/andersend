import type {
  ApiKey,
  EmailContentResponse,
  EmailContentState,
  EmailDelivery,
  EmailEvent,
  EmailEventType,
  EmailResponse,
  EmailStatus,
  EmailStatusResponse,
  Template,
  TemplateVariables,
} from "@andersseen/contracts";
import {
  parseStoredScopes,
  recipientDeliverySchema,
  summarizeDelivery,
  templateDesignSchema,
} from "@andersseen/contracts";
import type { ApiKeyRow, EmailContentRow, EmailEventRow, EmailRow, TemplateRow } from "./rows";

function parseJsonArray(value: string | null): string[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

function parseJsonRecord(value: string | null): Record<string, unknown> | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export function mapTemplateRow(row: TemplateRow): Template {
  return {
    id: row.id,
    projectId: row.project_id,
    name: row.name,
    slug: row.slug,
    subject: row.subject,
    html: row.html,
    text: row.text,
    variables: (parseJsonRecord(row.variables) ?? {}) as TemplateVariables,
    design: templateDesignSchema.safeParse(parseJsonRecord(row.design ?? null)).data ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function emailContentState(row: {
  sensitive: number;
  content_state: string;
}): EmailContentState {
  if (row.content_state === "purged") return "purged";
  return row.sensitive === 1 ? "sensitive" : "stored";
}

/** The JSON built by `SELECT_EMAIL_COLUMNS`: recipients with news, in the order of the message. */
export function mapDeliveries(value: string): EmailDelivery | null {
  const rows = JSON.parse(value) as (Record<string, unknown> & { total: number })[];
  if (rows.length === 0) return null;
  const recipients = rows.map((row) => recipientDeliverySchema.parse(row));
  return {
    summary: summarizeDelivery(
      recipients.map(({ result }) => result),
      Math.max(...rows.map((row) => row.total)),
    ),
    recipients,
  };
}

export function mapEmailRow(row: EmailRow): EmailResponse {
  return {
    id: row.id,
    projectId: row.project_id,
    providerMessageId: row.provider_message_id,
    from: row.from_address,
    to: parseJsonArray(row.to_addresses),
    cc: parseJsonArray(row.cc_addresses),
    bcc: parseJsonArray(row.bcc_addresses),
    replyTo: row.reply_to,
    subject: row.subject,
    templateId: row.template_id,
    templateSlug: row.template_slug,
    status: row.status as EmailStatus,
    sensitive: row.sensitive === 1,
    contentState: emailContentState(row),
    expiresAt: row.expires_at,
    errorCode: row.error_code,
    errorMessage: row.error_message,
    queuedAt: row.queued_at,
    sentAt: row.sent_at,
    deliveredAt: row.delivered_at,
    failedAt: row.failed_at,
    delivery: mapDeliveries(row.deliveries),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function mapEmailStatusRow(row: EmailRow): EmailStatusResponse {
  return {
    id: row.id,
    status: row.status as EmailStatus,
    sensitive: row.sensitive === 1,
    expiresAt: row.expires_at,
    errorCode: row.error_code,
    queuedAt: row.queued_at,
    sentAt: row.sent_at,
    deliveredAt: row.delivered_at,
    failedAt: row.failed_at,
    delivery: mapDeliveries(row.deliveries),
    updatedAt: row.updated_at,
  };
}

export function mapEmailContentRow(row: EmailContentRow): EmailContentResponse {
  return {
    id: row.id,
    contentState: emailContentState(row),
    subject: row.subject,
    html: row.html,
    text: row.text,
    variables: parseJsonRecord(row.variables) as EmailContentResponse["variables"],
    idempotencyKey: row.idempotency_key,
  };
}

/**
 * Event payloads are an allow-list projection, never a pass-through: only short scalar values under
 * known operational keys survive, so no future writer can leak content through `payload`.
 */
const EVENT_PAYLOAD_KEYS = [
  "code",
  "reason",
  "source",
  "attempt",
  "retryAt",
  "providerMessageId",
] as const;
const MAX_PAYLOAD_VALUE_LENGTH = 200;

export function sanitizeEventPayload(
  payload: Record<string, unknown> | null,
): Record<string, unknown> | null {
  if (!payload) return null;
  const safe: Record<string, unknown> = {};
  for (const key of EVENT_PAYLOAD_KEYS) {
    const value = payload[key];
    if (typeof value === "number" || typeof value === "boolean") safe[key] = value;
    else if (typeof value === "string" && value.length <= MAX_PAYLOAD_VALUE_LENGTH) {
      safe[key] = value;
    }
  }
  return Object.keys(safe).length > 0 ? safe : null;
}

export function mapEmailEventRow(row: EmailEventRow): EmailEvent {
  return {
    id: row.id,
    emailId: row.email_id,
    type: row.type as EmailEventType,
    payload: sanitizeEventPayload(parseJsonRecord(row.payload)),
    createdAt: row.created_at,
  };
}

export function mapApiKeyRow(row: ApiKeyRow): ApiKey {
  return {
    id: row.id,
    projectId: row.project_id,
    name: row.name,
    prefix: row.prefix,
    scopes: parseStoredScopes(row.scopes),
    lastUsedAt: row.last_used_at,
    createdAt: row.created_at,
    revokedAt: row.revoked_at,
  };
}
