import {
  MAX_EXPIRES_IN_SECONDS,
  MAX_SENSITIVE_EXPIRES_IN_SECONDS,
  MIN_EXPIRES_IN_SECONDS,
  isValidIdempotencyKey,
  sendEmailAcceptedResponseSchema,
} from "@andersseen/contracts";
import {
  AndersendAuthError,
  AndersendInvalidInputError,
  AndersendProviderError,
  AndersendRateLimitError,
} from "./errors";
import { DEFAULT_BASE_URL, type AndersendClientOptions } from "./http-client";

/**
 * The tiny structural contract consumers can copy into their own code instead of importing this
 * package. `AndersendClient` satisfies it.
 */
export interface EmailSender {
  send(message: {
    to: string;
    subject: string;
    text: string;
    html?: string;
  }): Promise<{ id: string }>;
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
const MAX_SUBJECT = 998;
const BARE_ADDRESS = /^[^\s<>,;"()[\]\\]+@[^\s<>,;"()[\]\\@]+\.[^\s<>,;"()[\]\\@]+$/;
const NAMED_ADDRESS = /^[^<>\r\n]+<[^\s<>,;]+@[^\s<>,;@]+\.[^\s<>,;@]+>$/;
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

function validate(message: SendMessage, defaultFrom?: string): string[] {
  const bad: string[] = [];
  const m = message as Partial<Record<keyof SendMessage, unknown>>;
  const str = (v: unknown): v is string => typeof v === "string";

  if (!str(m.to) || m.to.length > 320 || !BARE_ADDRESS.test(m.to.trim())) bad.push("to");
  if (
    !str(m.subject) ||
    !m.subject.trim() ||
    m.subject.length > MAX_SUBJECT ||
    CONTROL_CHARS.test(m.subject)
  ) {
    bad.push("subject");
  }
  if (!str(m.text) || !m.text.trim() || m.text.length > MAX_BODY) bad.push("text");
  if (m.html !== undefined && (!str(m.html) || m.html.length > MAX_BODY)) bad.push("html");
  for (const field of ["from", "replyTo"] as const) {
    const value = field === "from" ? (m.from ?? defaultFrom) : m.replyTo;
    if (value === undefined) continue;
    if (
      !str(value) ||
      value.length > 320 ||
      CONTROL_CHARS.test(value) ||
      !(BARE_ADDRESS.test(value.trim()) || NAMED_ADDRESS.test(value.trim()))
    ) {
      bad.push(field);
    }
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

function requestIdOf(body: unknown): string | undefined {
  const id = (body as { error?: { requestId?: unknown } } | null)?.error?.requestId;
  return typeof id === "string" ? id : undefined;
}

/**
 * Builds `client.send()`. Uses only `fetch`/`Headers`: safe in Cloudflare Workers. Never logs,
 * never retries on its own, and never puts secrets, recipients or bodies into errors.
 */
export function createSend(
  options: AndersendClientOptions,
): (message: SendMessage) => Promise<{ id: string }> {
  const baseUrl = options.baseUrl ?? DEFAULT_BASE_URL;

  return async (message: SendMessage) => {
    const invalid = validate(message, options.defaultFrom);
    if (invalid.length > 0) {
      throw new AndersendInvalidInputError(`Invalid message: ${invalid.join(", ")}`, invalid);
    }

    const headers = new Headers({
      Authorization: `Bearer ${options.apiKey}`,
      "Content-Type": "application/json",
    });
    if (message.idempotencyKey) headers.set("Idempotency-Key", message.idempotencyKey);

    const from = message.from ?? options.defaultFrom;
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

    let response: Response;
    try {
      const fetchImpl = options.fetch ?? fetch;
      response = await fetchImpl(`${baseUrl}/v1/emails`, {
        method: "POST",
        headers,
        body,
      });
    } catch {
      // The cause is dropped on purpose: it can echo the URL or request details.
      throw new AndersendProviderError(0, "network_error", "Could not reach the Andersend API", {
        retryable: true,
      });
    }

    if (response.ok) {
      const parsed = sendEmailAcceptedResponseSchema.safeParse(
        await response.json().catch(() => null),
      );
      if (!parsed.success) {
        throw new AndersendProviderError(
          response.status,
          "bad_response",
          "Unexpected response from the Andersend API",
          {
            retryable: false,
          },
        );
      }
      return { id: parsed.data.id };
    }

    const requestId = requestIdOf(await response.json().catch(() => null));
    const { status } = response;

    if (status === 429) {
      const retryAfter = Number(response.headers.get("Retry-After"));
      throw new AndersendRateLimitError(
        Number.isFinite(retryAfter) && retryAfter >= 0 ? retryAfter : undefined,
        requestId,
      );
    }
    if (status === 401 || status === 403 || status === 404) {
      throw new AndersendAuthError(
        status,
        status === 404 ? "not_found" : status === 401 ? "unauthorized" : "forbidden",
        status === 404
          ? "API endpoint not found; check baseUrl"
          : "API key rejected; check the key and its project",
        requestId,
      );
    }
    if (status >= 500 || status === 408) {
      throw new AndersendProviderError(
        status,
        "provider_error",
        "The Andersend API failed to accept the message",
        {
          retryable: true,
          requestId,
        },
      );
    }
    // Remaining 4xx (400/409/422...): the API rejected the input itself.
    throw new AndersendInvalidInputError("The API rejected the message", [], status, requestId);
  };
}
