import { createMiddleware } from "hono/factory";
import type { AppEnv } from "../types";

/**
 * Authenticated API responses can contain personal data and operational detail: they must never
 * be stored by a shared cache or the browser's disk cache. Applied to every `/v1/*` response,
 * including 401/403/error envelopes (set after `next()`, so it covers the error handler's output).
 */
export const privateNoStoreMiddleware = createMiddleware<AppEnv>(async (c, next) => {
  await next();
  c.header("Cache-Control", "private, no-store");
  c.header("Pragma", "no-cache");
  c.header("Vary", "Authorization");
  c.header("X-Content-Type-Options", "nosniff");
});
