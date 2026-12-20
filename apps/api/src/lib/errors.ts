import type { ApiErrorCode } from "@andersseen/contracts";

export class AppError extends Error {
  readonly code: ApiErrorCode;
  readonly details?: unknown;
  /** Sent as the `Retry-After` header (whole seconds) when the caller can usefully wait. */
  readonly retryAfterSeconds?: number;

  constructor(code: ApiErrorCode, message: string, details?: unknown, retryAfterSeconds?: number) {
    super(message);
    this.retryAfterSeconds = retryAfterSeconds;
    this.name = "AppError";
    this.code = code;
    this.details = details;
  }
}
