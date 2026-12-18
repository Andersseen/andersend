/**
 * Retention settings from environment variables, validated fail-SAFE: anything unrecognised can
 * only make cleanup less destructive (mode falls back to `report`, which never mutates), never more.
 *
 *  - RETENTION_MODE            `enforce` | `report` (count eligible rows and log them; delete nothing)
 *  - RETENTION_CONTENT_DAYS    days after a message settled before its stored content is erased (1-365)
 *  - RETENTION_RECIPIENT_DAYS  days before recipient addresses are erased once content is gone;
 *                              0 disables it. Never shorter than the content window.
 *
 * Per-message promises (expiry, erasing sensitive content when delivery settles) do NOT depend on
 * these settings: they are always on.
 */
export interface RetentionConfig {
  mode: "enforce" | "report";
  contentDays: number;
  recipientDays: number;
  /** Rows erased per category per maintenance pass. */
  batchSize: number;
}

export const DEFAULT_CONTENT_DAYS = 30;
export const DEFAULT_RECIPIENT_DAYS = 90;
export const RETENTION_BATCH_SIZE = 50;

function readInt(raw: unknown, fallback: number, min: number, max: number): number {
  if (typeof raw !== "string" || !/^\d+$/.test(raw.trim())) return fallback;
  const value = Number(raw);
  return value >= min && value <= max ? value : fallback;
}

export function resolveRetentionConfig(env: Env): RetentionConfig {
  const vars = env as unknown as Record<string, unknown>;
  const contentDays = readInt(vars.RETENTION_CONTENT_DAYS, DEFAULT_CONTENT_DAYS, 1, 365);
  let recipientDays = readInt(vars.RETENTION_RECIPIENT_DAYS, DEFAULT_RECIPIENT_DAYS, 0, 3650);
  if (recipientDays !== 0 && recipientDays < contentDays) recipientDays = contentDays;
  return {
    mode: vars.RETENTION_MODE === "enforce" ? "enforce" : "report",
    contentDays,
    recipientDays,
    batchSize: RETENTION_BATCH_SIZE,
  };
}
