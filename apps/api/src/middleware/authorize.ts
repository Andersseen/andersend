import { hasScopes, isApiScope, type ApiScope } from "@andersseen/contracts";
import { createMiddleware } from "hono/factory";
import { AppError } from "../lib/errors";
import type { AppEnv } from "../types";

/** Marks middleware produced by `requireScope`, so a test can prove every route is guarded. */
export const SCOPE_GUARD = Symbol.for("andersend.scopeGuard");

/**
 * Server-side authorization for one route: the authenticated key must hold EVERY listed scope.
 * It runs after `authMiddleware` (so invalid credentials are still 401) and BEFORE request
 * validation (so an unauthorized caller learns nothing about the body shape). Unknown scope names
 * are a programming error caught at startup; at runtime anything not explicitly granted is denied.
 */
export function requireScope(...required: ApiScope[]) {
  if (required.length === 0 || !required.every(isApiScope)) {
    throw new Error("requireScope needs one or more known API scopes");
  }
  const guard = createMiddleware<AppEnv>(async (c, next) => {
    const auth = c.get("auth");
    if (!auth || !hasScopes(auth.scopes, required)) {
      // Name the missing capability (not a secret) so a misconfigured consumer can self-diagnose.
      throw new AppError(
        "forbidden",
        `This API key lacks the required permission: ${required.join(", ")}`,
      );
    }
    await next();
  });
  Object.defineProperty(guard, SCOPE_GUARD, { value: required });
  return guard;
}
