import { zValidator } from "@hono/zod-validator";
import type { ZodType } from "zod";
import { AppError } from "./errors";

/**
 * Wraps `@hono/zod-validator` so every validation failure produces our standard `ApiError`
 * envelope instead of the library's default response. Issues are reduced to `{ path, code,
 * message }`: the library can attach the rejected input or expected/received values to an issue,
 * and a rejected value may be a recipient, a subject or a one-time code.
 */
export function validate<T extends ZodType>(target: "json" | "query" | "param", schema: T) {
  return zValidator(target, schema, (result) => {
    if (!result.success) {
      const issues = result.error.issues.map((issue) => ({
        path: issue.path.map((segment) => (typeof segment === "symbol" ? "?" : segment)),
        code: issue.code,
        message: issue.message,
      }));
      throw new AppError("validation_error", "Request validation failed", issues);
    }
  });
}
