export class AndersendApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly requestId?: string;

  constructor(status: number, code: string, message: string, requestId?: string) {
    super(message);
    this.name = "AndersendApiError";
    this.status = status;
    this.code = code;
    this.requestId = requestId;
  }
}

export type SendErrorKind = "invalid_input" | "auth_config" | "rate_limit" | "provider";

/**
 * Base class of every error thrown by `client.send()`. Extends `AndersendApiError`, so existing
 * `catch` blocks that check for it keep working. `status` is `0` when no HTTP response exists
 * (client-side validation, network failure).
 *
 * Messages are fixed strings: they never contain the API key, recipients, subject or body.
 */
export class AndersendSendError extends AndersendApiError {
  readonly kind: SendErrorKind;
  /** Whether retrying the same call later can succeed (always pair with an idempotency key). */
  readonly retryable: boolean;

  constructor(
    kind: SendErrorKind,
    status: number,
    code: string,
    message: string,
    options: { retryable: boolean; requestId?: string },
  ) {
    super(status, code, message, options.requestId);
    this.name = "AndersendSendError";
    this.kind = kind;
    this.retryable = options.retryable;
  }
}

/** The message was rejected as malformed, locally or by the API. Fix the input; do not retry. */
export class AndersendInvalidInputError extends AndersendSendError {
  /** Names of the offending fields (never their values). */
  readonly fields: string[];

  constructor(
    message: string,
    fields: string[],
    status = 0,
    requestId?: string,
    code = "validation_error",
  ) {
    super("invalid_input", status, code, message, { retryable: false, requestId });
    this.name = "AndersendInvalidInputError";
    this.fields = fields;
  }
}

/** Bad/revoked API key, forbidden, or a wrong base URL. Fix configuration; do not retry. */
export class AndersendAuthError extends AndersendSendError {
  constructor(status: number, code: string, message: string, requestId?: string) {
    super("auth_config", status, code, message, { retryable: false, requestId });
    this.name = "AndersendAuthError";
  }
}

/** HTTP 429. Retry after `retryAfterSeconds` when the server supplied it. */
export class AndersendRateLimitError extends AndersendSendError {
  readonly retryAfterSeconds?: number;

  constructor(retryAfterSeconds?: number, requestId?: string) {
    super("rate_limit", 429, "rate_limited", "Rate limit exceeded", { retryable: true, requestId });
    this.name = "AndersendRateLimitError";
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/** 5xx, timeouts, network failures or an unreadable response. `retryable` says which. */
export class AndersendProviderError extends AndersendSendError {
  constructor(
    status: number,
    code: string,
    message: string,
    options: { retryable: boolean; requestId?: string },
  ) {
    super("provider", status, code, message, options);
    this.name = "AndersendProviderError";
  }
}

/**
 * The client options are unusable (missing/blank API key, malformed or insecure `baseUrl`, bad
 * `timeoutMs`). Thrown synchronously by `createAndersendClient()`, before any request exists.
 * The message never contains the offending value, so it can never leak the API key.
 */
export class AndersendConfigError extends AndersendAuthError {
  constructor(message: string) {
    super(0, "invalid_config", message);
    this.name = "AndersendConfigError";
  }
}
