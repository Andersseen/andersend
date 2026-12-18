import { parseEmailAddress } from "@andersseen/contracts";

export type SenderDecision =
  | { allowed: true; email: string }
  | { allowed: false; reason: "malformed" | "not_allowed" };

export interface SenderPolicy {
  /** `false` when no allow-list is configured (local development only). */
  readonly restricted: boolean;
  evaluate(from: string): SenderDecision;
}

/**
 * Parses a comma-separated allow-list. Entries are either a full address
 * (`no-reply@andersseen.dev`) or a whole domain (`@andersseen.dev`). Malformed entries are
 * returned separately so configuration validation can surface them instead of ignoring them.
 */
export function parseAllowedSenders(raw: string | undefined): {
  addresses: Set<string>;
  domains: Set<string>;
  invalid: string[];
} {
  const addresses = new Set<string>();
  const domains = new Set<string>();
  const invalid: string[] = [];

  for (const entry of (raw ?? "").split(",")) {
    const value = entry.trim().toLowerCase();
    if (!value) continue;
    if (value.startsWith("@")) {
      if (/^@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(value)) domains.add(value.slice(1));
      else invalid.push(entry.trim());
      continue;
    }
    const parsed = parseEmailAddress(value);
    if (parsed && !parsed.name) addresses.add(parsed.email);
    else invalid.push(entry.trim());
  }
  return { addresses, domains, invalid };
}

/**
 * Andersend-side sender policy. Being allowed here does NOT mean Cloudflare has verified the
 * domain: that is a separate, remote prerequisite (see docs/production-runbook.md).
 */
export function createSenderPolicy(allowedSenders: string | undefined): SenderPolicy {
  const { addresses, domains } = parseAllowedSenders(allowedSenders);
  const restricted = addresses.size > 0 || domains.size > 0;

  return {
    restricted,
    evaluate(from) {
      const parsed = parseEmailAddress(from);
      if (!parsed) return { allowed: false, reason: "malformed" };
      if (!restricted || addresses.has(parsed.email) || domains.has(parsed.domain)) {
        return { allowed: true, email: parsed.email };
      }
      return { allowed: false, reason: "not_allowed" };
    },
  };
}
