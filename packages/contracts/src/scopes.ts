import { z } from "zod";

/**
 * API key capabilities. A key holds an explicit list of these; anything not listed is denied.
 * The vocabulary is deliberately flat and small (personal-platform scope, not an IAM system).
 *
 *  - emails:send     submit a message (POST /v1/emails). Replays of an idempotent request need nothing else.
 *  - emails:status   sanitized delivery status of ONE known message id (GET /v1/emails/:id/status).
 *  - emails:read     browse message METADATA (list, detail, events): recipients and lifecycle,
 *                    never bodies, subjects of sensitive messages, variables or idempotency keys.
 *  - emails:content  read stored subject/body/variables of NON-sensitive messages. Sensitive
 *                    messages are never readable through the API by any scope.
 *  - templates:read / templates:write   read, or create/modify/delete, templates.
 *  - api-keys:read   list API key metadata (never hashes).
 *  - stats:read      aggregate project statistics.
 *  - dev:reset       reset local development data (the route is 404 in production regardless).
 */
export const API_SCOPES = [
  "emails:send",
  "emails:status",
  "emails:read",
  "emails:content",
  "templates:read",
  "templates:write",
  "api-keys:read",
  "stats:read",
  "dev:reset",
] as const;

export const apiScopeSchema = z.enum(API_SCOPES);

export type ApiScope = z.infer<typeof apiScopeSchema>;

export const API_KEY_PRESET_NAMES = ["sender", "reader", "admin"] as const;
export type ApiKeyPreset = (typeof API_KEY_PRESET_NAMES)[number];

/**
 * Named scope bundles for the owner tooling. `sender` is the secure default for application
 * consumers (portfolio, ForgeCMS): submit + status, no read access to anything stored.
 */
export const API_KEY_PRESETS: Record<ApiKeyPreset, readonly ApiScope[]> = {
  sender: ["emails:send", "emails:status"],
  reader: ["emails:status", "emails:read", "templates:read", "stats:read"],
  admin: [
    "emails:send",
    "emails:status",
    "emails:read",
    "emails:content",
    "templates:read",
    "templates:write",
    "api-keys:read",
    "stats:read",
  ],
};

/** Local development credentials (seeded key, `ANDERSEND_API_KEY`) hold everything, locally only. */
export const ALL_API_SCOPES: readonly ApiScope[] = API_SCOPES;

/**
 * Behaviour for a key whose permission metadata is missing (`scopes IS NULL`: a key created by
 * tooling that predates scopes). It is NOT treated as administrative: it gets the sender preset.
 * Migration 0008 backfills the same value, so this only matters for keys minted after the
 * migration by an old script.
 */
export const LEGACY_KEY_SCOPES: readonly ApiScope[] = API_KEY_PRESETS.sender;

export function isApiScope(value: unknown): value is ApiScope {
  return typeof value === "string" && (API_SCOPES as readonly string[]).includes(value);
}

/**
 * Parses the stored representation (a JSON array of strings). Fails closed:
 *  - NULL / undefined        -> legacy sender preset (explicit, documented compatibility)
 *  - unparseable / not array -> no scopes
 *  - unknown strings         -> ignored (an old Worker never gains power from a newer scope name)
 */
export function parseStoredScopes(raw: string | null | undefined): ApiScope[] {
  if (raw === null || raw === undefined) return [...LEGACY_KEY_SCOPES];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  return [...new Set(parsed.filter(isApiScope))];
}

export function serializeScopes(scopes: readonly ApiScope[]): string {
  return JSON.stringify([...new Set(scopes)].sort());
}

export function hasScopes(granted: readonly string[], required: readonly ApiScope[]): boolean {
  return required.length > 0 && required.every((scope) => granted.includes(scope));
}
