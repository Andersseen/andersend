import {
  MAX_EXPIRES_IN_SECONDS,
  MAX_SENSITIVE_EXPIRES_IN_SECONDS,
  MIN_EXPIRES_IN_SECONDS,
  isValidIdempotencyKey,
  parseEmailAddress,
  sendEmailAcceptedResponseSchema,
  type EmailStatus,
  subjectProblem,
} from "@andersseen/contracts";
import {
  AndersendAuthError,
  AndersendInvalidInputError,
  AndersendProviderError,
  AndersendRateLimitError,
} from "./errors";
import {
  parseRetryAfter,
  performRequest,
  requestIdOf,
  type RequestOptions,
  type ResolvedConfig,
} from "./transport";

/**
 * The tiny structural contract consumers can copy into their own code instead of importing this
 * package. `AndersendClient` satisfies it. The policy fields are optional so an adapter can
 * forward them: a verification-email adapter that drops `sensitive` or `expiresInSeconds` would
 * silently weaken the protection of authentication messages.
 */
export interface EmailSender {
  send(message: {
    to: string;
    subject: string;
    text: string;
    html?: string;
    from?: string;
    replyTo?: string;
    idempotencyKey?: string;
    sensitive?: boolean;
    expiresInSeconds?: number;
  }): Promise<{ id: string }>;
}

export type SendOptions = RequestOptions;

/**
 * What `client.send()` resolves with. A new message is durably accepted (`queued`). A retry with the
 * `idempotencyKey` of an earlier message sends nothing and reports that message as it is NOW, which
 * can be `failed`: check `status` when you retry.
 */
export interface SendResult {
  id: string;
  status: EmailStatus;
  /** `true` when the key matched an earlier message, so this call sent nothing. */
  replayed: boolean;
}

export interface SendMessage {
  /** A single recipient address, e.g. `user@example.com`. */
  to: string;
  subject: string;
  /** Mandatory plain-text body. HTML is optional; text-only mail is fully supported. */
  text: string;
  html?: string;
  /** Defaults to the client's `defaultFrom`, then the API's default sender. */
  from?: string;
  replyTo?: string;
  /**
   * Makes retries after a transient failure safe: the API de-duplicates on it per project.
   * Generate ONE key per logical message (e.g. a UUID stored with the message or derived from the
   * form submission) and reuse it for every retry of that same message. A new key per retry
   * creates a new email. Reusing a key with a different payload is rejected (HTTP 409).
   */
  idempotencyKey?: string;
  /**
   * Declare that the message carries secrets (one-time code, password-reset or verification link).
   * The API then never exposes its content, keeps no template variables, gives it a bounded
   * lifetime and erases it as soon as delivery settles. Andersend does NOT detect this: set it
   * for every authentication-related message.
   */
  sensitive?: boolean;
  /**
   * The API refuses to send the message after this many seconds (30 to 604800; sensitive messages
   * 30 to 86400, default 900). Pick the lifetime of the code/link so a delayed queue or retry can
   * never deliver a code that is already dead.
   */
  expiresInSeconds?: number;
}

const MAX_BODY = 500_000;

function validate(message: SendMessage, defaultFrom?: string): string[] {
  const bad: string[] = [];
  const m = message as Partial<Record<keyof SendMessage, unknown>>;
  const str = (v: unknown): v is string => typeof v === "string";

  // The same address and subject rules the API enforces. `to` is one mailbox without a name.
  const to = str(m.to) ? parseEmailAddress(m.to) : null;
  if (!to || to.name !== null) bad.push("to");
  if (!str(m.subject) || subjectProblem(m.subject)) bad.push("subject");
  if (!str(m.text) || !m.text.trim() || m.text.length > MAX_BODY) bad.push("text");
  if (m.html !== undefined && (!str(m.html) || m.html.length > MAX_BODY)) bad.push("html");
  for (const field of ["from", "replyTo"] as const) {
    const value = field === "from" ? (m.from ?? defaultFrom) : m.replyTo;
    if (value === undefined) continue;
    if (!str(value) || !parseEmailAddress(value)) bad.push(field);
  }
  if (m.sensitive !== undefined && typeof m.sensitive !== "boolean") bad.push("sensitive");
  if (m.expiresInSeconds !== undefined) {
    const limit = m.sensitive === true ? MAX_SENSITIVE_EXPIRES_IN_SECONDS : MAX_EXPIRES_IN_SECONDS;
    const seconds = m.expiresInSeconds;
    if (
      typeof seconds !== "number" ||
      !Number.isInteger(seconds) ||
      seconds < MIN_EXPIRES_IN_SECONDS ||
      seconds > limit
    ) {
      bad.push("expiresInSeconds");
    }
  }
  // Same rule the API enforces (1-255 visible ASCII, no spaces), so a key the SDK accepts is
  // never rejected by the server.
  if (m.idempotencyKey !== undefined && !isValidIdempotencyKey(m.idempotencyKey)) {
    bad.push("idempotencyKey");
  }
  return bad;
}

/**
 * Builds `client.send()`. Uses only `fetch`/`Headers`: safe in Cloudflare Workers. Never logs,
 * never retries on its own, and never puts secrets, recipients or bodies into errors.
 */
export function createSend(
  config: ResolvedConfig,
): (message: SendMessage, options?: SendOptions) => Promise<SendResult> {
  return async (message: SendMessage, options?: SendOptions) => {
    const invalid = validate(message, config.defaultFrom);
    if (invalid.length > 0) {
      throw new AndersendInvalidInputError(`Invalid message: ${invalid.join(", ")}`, invalid);
    }

    const headers = new Headers({
      Authorization: `Bearer ${config.apiKey}`,
      "Content-Type": "application/json",
    });
    if (message.idempotencyKey) headers.set("Idempotency-Key", message.idempotencyKey);

    const from = message.from ?? config.defaultFrom;
    const body = JSON.stringify({
      to: [message.to.trim()],
      subject: message.subject,
      text: message.text,
      ...(message.html !== undefined ? { html: message.html } : {}),
      ...(from !== undefined ? { from } : {}),
      ...(message.replyTo !== undefined ? { replyTo: message.replyTo } : {}),
      ...(message.sensitive === true ? { sensitive: true } : {}),
      ...(message.expiresInSeconds !== undefined
        ? { expiresInSeconds: message.expiresInSeconds }
        : {}),
    });

    const raw = await performRequest(
      config,
      "/v1/emails",
      { method: "POST", headers, body },
      options?.signal,
    );

    if (raw.ok) {
      const parsed = sendEmailAcceptedResponseSchema.safeParse(raw.body);
      if (!parsed.success) {
        // A 2xx we cannot read: the message may well be queued. Not safe to blindly retry
        // without the idempotency key, and a retry cannot fix a contract mismatch.
        throw new AndersendProviderError(
          raw.status,
          "bad_response",
          "Unexpected response from the Andersend API",
          { retryable: false },
        );
      }
      return {
        id: parsed.data.id,
        status: parsed.data.status,
        replayed: raw.headers.get("Idempotent-Replayed") === "true",
      };
    }

    const requestId = requestIdOf(raw.body);
    const { status } = raw;

    if (status === 429) {
      throw new AndersendRateLimitError(parseRetryAfter(raw.headers.get("Retry-After")), requestId);
    }
    if (status === 401 || status === 403 || status === 404) {
      throw new AndersendAuthError(
        status,
        status === 404 ? "not_found" : status === 401 ? "unauthorized" : "forbidden",
        status === 404
          ? "API endpoint not found; check baseUrl"
          : status === 401
            ? "API key rejected; check the key and its project"
            : "API key not permitted to send; check its scopes (emails:send) and sender policy",
        requestId,
      );
    }
    if (status >= 500 || status === 408) {
      throw new AndersendProviderError(
        status,
        "provider_error",
        "The Andersend API failed to accept the message",
        { retryable: true, requestId },
      );
    }
    if (status === 409) {
      throw new AndersendInvalidInputError(
        "Conflict: the idempotencyKey was already used with a different message, or that message is still being accepted",
        ["idempotencyKey"],
        409,
        requestId,
        "conflict",
      );
    }
    // Remaining 4xx (400/413/422...): the API rejected the input itself.
    throw new AndersendInvalidInputError("The API rejected the message", [], status, requestId);
  };
}
