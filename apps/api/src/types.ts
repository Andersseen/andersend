import type { ApiScope } from "@andersseen/contracts";

/** Authenticated caller, set by `authMiddleware` and read by authorization and routes. */
export interface AuthContext {
  projectId: string;
  apiKeyId: string | null;
  scopes: ApiScope[];
}

export interface AppVariables {
  requestId: string;
  projectId: string;
  auth: AuthContext;
}

export type AppEnv = { Bindings: Env; Variables: AppVariables };
