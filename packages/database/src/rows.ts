/** Raw D1 row shapes: snake_case columns, JSON-encoded array/object fields. */

export interface ProjectRow {
  id: string;
  name: string;
  slug: string;
  created_at: string;
  updated_at: string;
}

export interface ApiKeyRow {
  id: string;
  project_id: string;
  name: string;
  prefix: string;
  key_hash: string;
  /** JSON array of scope names; NULL for a key that predates scopes. */
  scopes: string | null;
  /** Per-key sending-limit overrides (migration 0009); NULL = deployment default. */
  limit_requests_per_minute?: number | null;
  limit_emails_per_hour?: number | null;
  limit_emails_per_day?: number | null;
  last_used_at: string | null;
  created_at: string;
  revoked_at: string | null;
}

export interface TemplateRow {
  id: string;
  project_id: string;
  name: string;
  slug: string;
  subject: string;
  html: string;
  text: string;
  variables: string;
  created_at: string;
  updated_at: string;
  /** Absent until migration 0011 is applied. */
  design?: string | null;
}

/** Operational columns only: never body, subject (for sensitive rows), variables or idempotency key. */
export interface EmailRow {
  id: string;
  project_id: string;
  provider_message_id: string | null;
  from_address: string;
  to_addresses: string;
  cc_addresses: string;
  bcc_addresses: string;
  reply_to: string | null;
  /** NULL when the subject must not be exposed (sensitive or purged); selected via SQL CASE. */
  subject: string | null;
  template_id: string | null;
  template_slug: string | null;
  status: string;
  sensitive: number;
  content_state: string;
  expires_at: string | null;
  error_code: string | null;
  error_message: string | null;
  queued_at: string | null;
  sent_at: string | null;
  delivered_at: string | null;
  failed_at: string | null;
  /** JSON array of `email_deliveries` rows; `[]` when there is no news. */
  deliveries: string;
  created_at: string;
  updated_at: string;
}

export interface EmailContentRow {
  id: string;
  sensitive: number;
  content_state: string;
  subject: string | null;
  html: string | null;
  text: string | null;
  variables: string | null;
  idempotency_key: string | null;
}

export interface EmailEventRow {
  id: string;
  email_id: string;
  type: string;
  payload: string | null;
  created_at: string;
}
