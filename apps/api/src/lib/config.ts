import { DEFAULT_FROM_ADDRESS, EMAIL_PROVIDERS, parseEmailAddress } from "@andersseen/contracts";
import { createSenderPolicy, parseAllowedSenders, type SenderPolicy } from "@andersseen/email-core";

const KNOWN_ENVIRONMENTS = ["local", "development", "test", "staging", "production"] as const;

/** Stable, non-sensitive codes. They are safe to return from `/health` and to log. */
export type ConfigIssue =
  | "environment_invalid"
  | "email_provider_invalid"
  | "mock_provider_in_production"
  | "email_binding_missing"
  | "queue_binding_missing"
  | "sender_policy_missing_in_production"
  | "allowed_senders_invalid"
  | "default_from_invalid"
  | "default_from_not_allowed";

export interface EmailConfig {
  valid: boolean;
  issues: ConfigIssue[];
  /** `null` when `EMAIL_PROVIDER` is not a recognised value. */
  provider: "mock" | "cloudflare" | null;
  production: boolean;
  defaultFrom: string;
  senderPolicy: SenderPolicy;
  bindings: { queue: boolean; email: boolean };
}

/**
 * `wrangler types` narrows `vars` to the literals in wrangler.jsonc, so the values are widened
 * to `string` here: a deployed environment can hold anything.
 */
function raw(env: Env, key: "ENVIRONMENT" | "EMAIL_PROVIDER" | "DEFAULT_FROM" | "ALLOWED_SENDERS") {
  const value: unknown = (env as unknown as Record<string, unknown>)[key];
  return typeof value === "string" ? value.trim() : "";
}

/** Unknown or missing `ENVIRONMENT` values are treated as production (fail closed). */
export function isProductionEnvironment(env: Env): boolean {
  const environment = raw(env, "ENVIRONMENT");
  return (
    !(KNOWN_ENVIRONMENTS as readonly string[]).includes(environment) || environment === "production"
  );
}

/**
 * Single source of truth for "is this deployment allowed to send, and how". Pure: it only reads
 * `env`, never touches the network, so `/health`, the producer route and the queue consumer all
 * agree.
 */
export function resolveEmailConfig(env: Env): EmailConfig {
  const issues: ConfigIssue[] = [];
  const environment = raw(env, "ENVIRONMENT");
  const production = isProductionEnvironment(env);
  if (!(KNOWN_ENVIRONMENTS as readonly string[]).includes(environment)) {
    issues.push("environment_invalid");
  }

  const requested = raw(env, "EMAIL_PROVIDER");
  const provider = (EMAIL_PROVIDERS as readonly string[]).includes(requested)
    ? (requested as "mock" | "cloudflare")
    : null;
  if (!provider) issues.push("email_provider_invalid");
  if (provider === "mock" && production) issues.push("mock_provider_in_production");

  const hasEmailBinding = Boolean((env as { EMAIL?: unknown }).EMAIL);
  const hasQueueBinding = Boolean((env as { EMAIL_QUEUE?: unknown }).EMAIL_QUEUE);
  if (provider === "cloudflare" && !hasEmailBinding) issues.push("email_binding_missing");
  if (!hasQueueBinding) issues.push("queue_binding_missing");

  const allowedRaw = raw(env, "ALLOWED_SENDERS");
  const parsedAllowed = parseAllowedSenders(allowedRaw);
  if (parsedAllowed.invalid.length > 0) issues.push("allowed_senders_invalid");
  const senderPolicy = createSenderPolicy(allowedRaw);
  if (production && !senderPolicy.restricted) issues.push("sender_policy_missing_in_production");

  const configuredFrom = raw(env, "DEFAULT_FROM");
  const defaultFrom = configuredFrom || DEFAULT_FROM_ADDRESS;
  if (configuredFrom && !parseEmailAddress(configuredFrom)) {
    issues.push("default_from_invalid");
  } else if (!senderPolicy.evaluate(defaultFrom).allowed && senderPolicy.restricted) {
    issues.push("default_from_not_allowed");
  }

  return {
    valid: issues.length === 0,
    issues,
    provider,
    production,
    defaultFrom,
    senderPolicy,
    bindings: { queue: hasQueueBinding, email: hasEmailBinding },
  };
}
