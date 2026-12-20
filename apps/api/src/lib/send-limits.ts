import { consumeAllowances, type AllowanceSpec } from "@andersseen/database";
import { AppError } from "./errors";
import type { AuthContext } from "../types";

/**
 * Sending limits for transactional consumer keys (OpenSpec `first-consumer-readiness`).
 *
 * Two independent layers, both strict (D1 serialises the counter writes; see `allowances.ts`):
 *   1. request-level, per key, per minute  - every authenticated, authorized `POST /v1/emails`
 *      call, including idempotent replays and invalid bodies (they all cost Worker + D1 time);
 *   2. accepted-email level - NEW logical emails only, per key (hour, day) and per project (day),
 *      consumed in the same D1 transaction that accepts the email. Replays never consume it.
 *
 * Counters are keyed by internal ids (`key:<id>`, `project:<id>`): never raw keys or content.
 */
export interface SendLimits {
  requestsPerMinute: number;
  emailsPerHour: number;
  emailsPerDay: number;
  projectEmailsPerDay: number;
}

/** Conservative built-in defaults for a personal service; deployments override via `SEND_LIMIT_*`. */
export const DEFAULT_SEND_LIMITS: SendLimits = {
  requestsPerMinute: 30,
  emailsPerHour: 20,
  emailsPerDay: 100,
  projectEmailsPerDay: 200,
};

const MAX_LIMIT = 1_000_000;

/** A positive integer within bounds, or `null` (unset / malformed -> fall back, never "unlimited"). */
export function parseLimit(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isInteger(value) && value >= 1 && value <= MAX_LIMIT ? value : null;
  }
  if (typeof value !== "string" || !/^\d{1,7}$/.test(value.trim())) return null;
  return parseLimit(Number(value.trim()));
}

const VARS = {
  requestsPerMinute: "SEND_LIMIT_REQUESTS_PER_MINUTE",
  emailsPerHour: "SEND_LIMIT_EMAILS_PER_HOUR",
  emailsPerDay: "SEND_LIMIT_EMAILS_PER_DAY",
  projectEmailsPerDay: "SEND_LIMIT_PROJECT_EMAILS_PER_DAY",
} as const;

/** Deployment limits. A missing or malformed variable yields the safe built-in default. */
export function resolveSendLimits(env: Env, overrides?: AuthContext["limits"]): SendLimits {
  const raw = env as unknown as Record<string, unknown>;
  const pick = (name: keyof SendLimits, override: number | null | undefined) =>
    parseLimit(override) ?? parseLimit(raw[VARS[name]]) ?? DEFAULT_SEND_LIMITS[name];
  return {
    requestsPerMinute: pick("requestsPerMinute", overrides?.requestsPerMinute),
    emailsPerHour: pick("emailsPerHour", overrides?.emailsPerHour),
    emailsPerDay: pick("emailsPerDay", overrides?.emailsPerDay),
    // Project aggregate is deployment-wide; a key override never raises it.
    projectEmailsPerDay: pick("projectEmailsPerDay", null),
  };
}

/** Counter scope of the caller: the key id, or a fixed id for the local dev key. */
export function keyScope(auth: AuthContext): string {
  return `key:${auth.apiKeyId ?? `dev-${auth.projectId}`}`;
}

export function requestAllowance(env: Env, auth: AuthContext): AllowanceSpec {
  return {
    scope: keyScope(auth),
    bucket: "req-minute",
    limit: resolveSendLimits(env, auth.limits).requestsPerMinute,
  };
}

/** Allowances a NEW accepted email consumes atomically with its acceptance. */
export function acceptanceAllowances(env: Env, auth: AuthContext): AllowanceSpec[] {
  const limits = resolveSendLimits(env, auth.limits);
  return [
    { scope: keyScope(auth), bucket: "email-hour", limit: limits.emailsPerHour },
    { scope: keyScope(auth), bucket: "email-day", limit: limits.emailsPerDay },
    { scope: `project:${auth.projectId}`, bucket: "email-day", limit: limits.projectEmailsPerDay },
  ];
}

export function rateLimitedError(kind: "request" | "allowance", retryAfterSeconds: number) {
  return new AppError(
    "rate_limited",
    kind === "request"
      ? "Too many requests for this API key; retry after the indicated delay"
      : "The sending allowance for this API key or project is exhausted; retry after the indicated delay",
    { limit: kind === "request" ? "requests_per_minute" : "accepted_emails" },
    retryAfterSeconds,
  );
}

/**
 * Consumes one request unit. Over limit -> 429 with `Retry-After`. If the counter store itself
 * fails the request is refused (503): an unavailable limiter must not become "unlimited sending".
 */
export async function enforceRequestLimit(db: D1Database, env: Env, auth: AuthContext) {
  let result;
  try {
    result = await consumeAllowances(db, [requestAllowance(env, auth)]);
  } catch {
    // Never log the exception message (it can carry SQL parameters); the request id correlates.
    throw new AppError("provider_unavailable", "Sending is temporarily unavailable");
  }
  if (!result.ok) throw rateLimitedError("request", result.retryAfterSeconds);
}
