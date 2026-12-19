import type { ApiScope } from "@andersseen/contracts";

/** Authenticated caller, set by `authMiddleware` and read by authorization and routes. */
export interface AuthContext {
  projectId: string;
  apiKeyId: string | null;
  scopes: ApiScope[];
  /** Per-key sending-limit overrides stored with the key; `null` fields use the deployment default. */
  limits: KeyLimitOverrides;
}

export interface KeyLimitOverrides {
  requestsPerMinute: number | null;
  emailsPerHour: number | null;
  emailsPerDay: number | null;
}

export const NO_LIMIT_OVERRIDES: KeyLimitOverrides = {
  requestsPerMinute: null,
  emailsPerHour: null,
  emailsPerDay: null,
};

export interface AppVariables {
  requestId: string;
  projectId: string;
  auth: AuthContext;
}

export type AppEnv = { Bindings: Env; Variables: AppVariables };
