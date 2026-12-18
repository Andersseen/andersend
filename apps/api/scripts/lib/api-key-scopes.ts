import {
  API_KEY_PRESETS,
  API_KEY_PRESET_NAMES,
  API_SCOPES,
  isApiScope,
  serializeScopes,
  type ApiKeyPreset,
  type ApiScope,
} from "@andersseen/contracts";

export type ScopeSelection = { scopes: ApiScope[]; label: string } | { error: string };

/**
 * Resolves `--preset` / `--scopes` for the owner tooling. The default is the LEAST-privilege
 * `sender` preset; administrative access must be asked for by name, and an unknown scope is an
 * error (never silently dropped, never widened).
 */
export function selectScopes(args: { preset?: string; scopes?: string }): ScopeSelection {
  if (args.preset !== undefined && args.scopes !== undefined) {
    return { error: "Use either --preset or --scopes, not both." };
  }
  if (args.scopes !== undefined) {
    const requested = args.scopes
      .split(",")
      .map((scope) => scope.trim())
      .filter(Boolean);
    if (requested.length === 0) return { error: "--scopes needs at least one scope." };
    const unknown = requested.filter((scope) => !isApiScope(scope));
    if (unknown.length > 0) {
      return {
        error: `Unknown scope(s): ${unknown.join(", ")}. Valid scopes: ${API_SCOPES.join(", ")}.`,
      };
    }
    return { scopes: [...new Set(requested as ApiScope[])].sort(), label: "custom" };
  }
  const preset = (args.preset ?? "sender") as ApiKeyPreset;
  if (!(API_KEY_PRESET_NAMES as readonly string[]).includes(preset)) {
    return {
      error: `Unknown preset "${preset}". Valid presets: ${API_KEY_PRESET_NAMES.join(", ")}.`,
    };
  }
  return { scopes: [...API_KEY_PRESETS[preset]].sort(), label: preset };
}

export const sqlString = (value: string) => `'${value.replace(/'/g, "''")}'`;

export const scopesSql = (scopes: ApiScope[]) => sqlString(serializeScopes(scopes));

/** True when the selection grants anything beyond submitting mail and reading its status. */
export function isElevated(scopes: ApiScope[]): boolean {
  const sender = new Set<ApiScope>(API_KEY_PRESETS.sender);
  return scopes.some((scope) => !sender.has(scope));
}
