export interface LimitSelection {
  requestsPerMinute?: number | null;
  emailsPerHour?: number | null;
  emailsPerDay?: number | null;
}

const MAX = 1_000_000;

function parseOne(label: string, raw: string | undefined): number | null | undefined | string {
  if (raw === undefined) return undefined;
  if (raw === "default") return null; // clear the override -> deployment default
  if (!/^\d{1,7}$/.test(raw)) return `${label} must be a positive integer or "default".`;
  const n = Number(raw);
  return n >= 1 && n <= MAX ? n : `${label} must be between 1 and ${MAX}.`;
}

/** Validates the CLI flags. `undefined` = leave unchanged, `null` = reset to the default. */
export function selectLimits(args: {
  requestsPerMinute?: string;
  emailsPerHour?: string;
  emailsPerDay?: string;
}): LimitSelection | { error: string } {
  const parsed = {
    requestsPerMinute: parseOne("--requests-per-minute", args.requestsPerMinute),
    emailsPerHour: parseOne("--emails-per-hour", args.emailsPerHour),
    emailsPerDay: parseOne("--emails-per-day", args.emailsPerDay),
  };
  for (const value of Object.values(parsed)) if (typeof value === "string") return { error: value };
  const selection = parsed as LimitSelection;
  if (Object.values(selection).every((v) => v === undefined)) {
    return {
      error: "Give at least one of --requests-per-minute, --emails-per-hour, --emails-per-day.",
    };
  }
  return selection;
}

/** `SET` clause for the provided limits only (numbers are validated integers, never raw input). */
export function limitsSetClause(selection: LimitSelection): string {
  const columns: [keyof LimitSelection, string][] = [
    ["requestsPerMinute", "limit_requests_per_minute"],
    ["emailsPerHour", "limit_emails_per_hour"],
    ["emailsPerDay", "limit_emails_per_day"],
  ];
  return columns
    .filter(([key]) => selection[key] !== undefined)
    .map(([key, column]) => `${column} = ${selection[key] === null ? "NULL" : selection[key]}`)
    .join(", ");
}
