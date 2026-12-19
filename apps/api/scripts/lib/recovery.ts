import {
  buildRecoveryReport,
  buildRetentionReport,
  buildResolve,
  type ResolveOutcome,
  type Stmt,
} from "@andersseen/database";

/** Inlines bound parameters as SQL literals for `wrangler d1 execute` (it cannot bind). */
export function toLiteralSql(stmt: Stmt): string {
  const literal = (value: unknown): string => {
    if (value === null || value === undefined) return "NULL";
    if (typeof value === "number") {
      if (!Number.isFinite(value)) throw new Error("non-finite number in statement");
      return String(value);
    }
    if (typeof value === "boolean") return value ? "1" : "0";
    return `'${String(value).replace(/'/g, "''")}'`;
  };
  // SQLite numbering: a bare `?` takes the largest index used so far plus one.
  let highest = 0;
  return `${stmt.sql.replace(/\?(\d+)?/g, (_match, index?: string) => {
    const n = index ? Number(index) : highest + 1;
    highest = Math.max(highest, n);
    return literal(stmt.params[n - 1]);
  })};`;
}

export interface RecoveryArgs {
  command: "inspect" | "resolve" | "retention";
  project: string;
  remote: boolean;
  limit: number;
  email?: string;
  outcome?: ResolveOutcome;
  providerMessageId?: string;
  apply: boolean;
  acceptDuplicateRisk: boolean;
}

const OUTCOMES: ResolveOutcome[] = ["sent", "failed", "resend"];
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const EMAIL_ID = /^email_[0-9a-f-]{36}$/;
const MESSAGE_ID = /^[\x21-\x7e]{1,200}$/;

/** Validates CLI input. Returns an error string so tests (and the CLI) can print it. */
export function validateRecoveryArgs(a: RecoveryArgs): string | null {
  if (!a.project || !SLUG.test(a.project)) return "--project <slug> is required (lowercase slug).";
  if (!Number.isInteger(a.limit) || a.limit < 1 || a.limit > 200) return "--limit must be 1-200.";
  if (a.command === "inspect" || a.command === "retention") return null;
  if (!a.email || !EMAIL_ID.test(a.email)) return "--email <email_id> is required (one email).";
  if (!a.outcome || !OUTCOMES.includes(a.outcome))
    return "--outcome must be sent, failed or resend.";
  if (a.outcome === "sent" && !(a.providerMessageId && MESSAGE_ID.test(a.providerMessageId))) {
    return "--outcome sent requires --provider-message-id (from the Worker logs or the provider).";
  }
  if (a.outcome === "resend" && a.apply && !a.acceptDuplicateRisk) {
    return "--outcome resend can deliver a duplicate; add --accept-duplicate-risk to confirm.";
  }
  return null;
}

export function inspectStatements(project: string, limit: number): Record<string, string> {
  const report = buildRecoveryReport({ projectSlug: project, now: new Date(), limit });
  return Object.fromEntries(
    Object.entries(report).map(([name, stmt]) => [name, toLiteralSql(stmt)]),
  );
}

export function resolveStatements(a: RecoveryArgs): string[] {
  return buildResolve({
    projectSlug: a.project,
    emailId: a.email!,
    outcome: a.outcome!,
    providerMessageId: a.providerMessageId,
    now: new Date(),
  }).map(toLiteralSql);
}

export interface RetentionArgs {
  contentDays: number;
  recipientDays: number;
}

/** Read-only counts of what the retention policy would erase (the operator dry run). */
export function retentionStatements(
  project: string,
  policy: RetentionArgs,
): Record<string, string> {
  const report = buildRetentionReport({ projectSlug: project, now: new Date(), policy });
  return Object.fromEntries(
    Object.entries(report).map(([name, stmt]) => [name, toLiteralSql(stmt)]),
  );
}

/**
 * Read-only check run BEFORE a resend is applied, so the operator is told why it will be refused
 * (the guarded statements refuse it in any case): expired and purged messages are never replayed.
 */
export function resendPreflightSql(a: RecoveryArgs): string {
  const id = a.email!.replace(/'/g, "''");
  const slug = a.project.replace(/'/g, "''");
  return `SELECT status, sensitive, content_state AS contentState, expires_at AS expiresAt FROM emails WHERE id = '${id}' AND project_id = (SELECT id FROM projects WHERE slug = '${slug}');`;
}

export function resendRefusal(
  row:
    | { status?: unknown; sensitive?: unknown; contentState?: unknown; expiresAt?: unknown }
    | undefined,
  now: Date,
): string | null {
  if (!row) return "Email not found in this project.";
  if (row.status !== "delivery_unknown")
    return `Email is "${String(row.status)}", not delivery_unknown.`;
  if (row.contentState === "purged")
    return "Its content was erased; the message cannot be reconstructed or resent.";
  if (row.sensitive === 1) return "Sensitive messages are never resent.";
  if (typeof row.expiresAt === "string" && row.expiresAt <= now.toISOString()) {
    return "The message has expired; an expired message is never resent.";
  }
  return null;
}
