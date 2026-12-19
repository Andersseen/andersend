import { API_ERROR_STATUS } from "@andersseen/contracts";
import type { ErrorHandler } from "hono";
import { HTTPException } from "hono/http-exception";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { AppError } from "../lib/errors";
import { safeErrorCode, safeErrorName } from "../lib/safe-log";
import type { AppEnv } from "../types";

/**
 * The only place unexpected failures are turned into a response and a log line.
 *
 * Neither ever contains the exception's message or stack: those can carry API keys, Authorization
 * headers, recipients, subjects, template variables, one-time codes, SQL parameters or provider
 * secrets. Diagnostics are the request ID (also returned to the caller), the route PATTERN, the
 * project ID and a stable sanitized code/name; correlate with the queue logs by email ID.
 */
export const errorHandler: ErrorHandler<AppEnv> = (err, c) => {
  const requestId = c.get("requestId") ?? "unknown";

  if (err instanceof AppError) {
    const status = API_ERROR_STATUS[err.code] as ContentfulStatusCode;
    if (err.retryAfterSeconds !== undefined) {
      c.header("Retry-After", String(Math.max(1, Math.ceil(err.retryAfterSeconds))));
    }
    return c.json(
      { error: { code: err.code, message: err.message, requestId, details: err.details } },
      status,
    );
  }

  // Framework-raised client errors (malformed JSON body, ...): fixed message, never the original.
  if (err instanceof HTTPException && err.status >= 400 && err.status < 500) {
    return c.json(
      {
        error: {
          code: "validation_error",
          message: "The request could not be parsed",
          requestId,
        },
      },
      API_ERROR_STATUS.validation_error as ContentfulStatusCode,
    );
  }

  let route = "unknown";
  try {
    route = `${c.req.method} ${c.req.routePath}`;
  } catch {
    // Route lookup is best-effort diagnostics only.
  }
  console.error(
    JSON.stringify({
      level: "error",
      message: "Unhandled error",
      requestId,
      projectId: c.get("projectId"),
      operation: route,
      errorCode: safeErrorCode(err),
      errorName: safeErrorName(err),
    }),
  );

  return c.json(
    { error: { code: "internal_error", message: "Something went wrong", requestId } },
    500,
  );
};
