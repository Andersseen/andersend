import { parseEmailAddress } from "@andersseen/contracts";
import { EmailProviderError, type ProviderErrorClass } from "../errors";
import type { EmailProvider, EmailProviderResult, RenderedEmail } from "../provider";

/**
 * Converts `Name <email@example.com>` into the `EmailAddress` object the `send_email` binding
 * accepts, and passes bare addresses through as strings. Malformed input never reaches Cloudflare.
 */
function toBindingAddress(address: string): string | EmailAddress {
  const parsed = parseEmailAddress(address);
  if (!parsed) {
    throw new EmailProviderError("invalid_address", "An email address is malformed", "permanent");
  }
  return parsed.name ? { name: parsed.name, email: parsed.email } : parsed.email;
}

/**
 * Documented `send()` error codes (developers.cloudflare.com/email-service/api/send-emails/
 * workers-api/, "Error codes"), each mapped to a fixed, non-sensitive message. Raw exception
 * messages are never persisted: they can echo recipient addresses.
 */
const KNOWN_ERRORS: Record<string, string> = {
  E_VALIDATION_ERROR: "Cloudflare rejected the message as invalid",
  E_FIELD_MISSING: "Cloudflare rejected the message: a required field is missing",
  E_TOO_MANY_RECIPIENTS: "Too many recipients (to, cc and bcc combined may not exceed 50)",
  E_SENDER_NOT_VERIFIED:
    "The sender is not allowed by the Email binding's allowed_sender_addresses",
  E_SENDER_DOMAIN_NOT_AVAILABLE: "The sender domain is not onboarded for Cloudflare Email Sending",
  E_SENDER_DOMAIN_NOT_CONFIGURED: "Cloudflare Email Sending is not configured for this account",
  E_EMAIL_SENDING_NOT_READY: "Sending-domain onboarding is not finished yet",
  E_RECIPIENT_NOT_ALLOWED: "A recipient is not allowed by the Email binding or the sending domain",
  E_RECIPIENT_PLAN_RESTRICTED:
    "The current Cloudflare plan only allows verified destination addresses",
  E_RECIPIENT_SUPPRESSED: "A recipient or the sender is on the Cloudflare suppression list",
  E_ACCOUNT_SUSPENDED: "Cloudflare has paused Email Sending for this account",
  E_CONTENT_TOO_LARGE: "The message exceeds the maximum size",
  E_DELIVERY_FAILED: "The recipient mail server rejected the message",
  E_RATE_LIMIT_EXCEEDED: "Cloudflare send rate limit reached",
  E_DAILY_LIMIT_EXCEEDED: "Cloudflare daily sending quota reached",
  E_INTERNAL_SERVER_ERROR: "Cloudflare Email Service is temporarily unavailable",
};

/**
 * Replay-safety classification. Cloudflare documents NO idempotency/deduplication for `send()` and
 * does not document any error code as "the message was definitely not accepted" (checked against
 * developers.cloudflare.com/email-service/api/send-emails/workers-api/). So the default for any
 * code not listed here, and for every non-coded failure, is `unknown`: never retried.
 *
 *  - retryable: `E_EMAIL_SENDING_NOT_READY` (docs: "Retry the send later") and
 *    `E_RATE_LIMIT_EXCEEDED` (a limiter rejection that precedes acceptance; the docs' own sample
 *    treats it as "try again later"). The latter is the one judgement call: the residual risk is a
 *    duplicate if Cloudflare reported the limit after accepting, and is bounded by the retry cap.
 *  - quota: `E_DAILY_LIMIT_EXCEEDED`, a limiter rejection like the one above (same residual risk),
 *    except that waiting minutes cannot help.
 *  - E_INTERNAL_SERVER_ERROR is deliberately `unknown`: a server fault can follow acceptance.
 *  - E_DELIVERY_FAILED is `permanent`: the recipient's server rejected it.
 */
const CLASSIFICATION: Record<string, ProviderErrorClass> = {
  E_VALIDATION_ERROR: "permanent",
  E_FIELD_MISSING: "permanent",
  E_TOO_MANY_RECIPIENTS: "permanent",
  E_TOO_MANY_ATTACHMENTS: "permanent",
  E_SENDER_NOT_VERIFIED: "configuration",
  E_SENDER_DOMAIN_NOT_AVAILABLE: "configuration",
  E_SENDER_DOMAIN_NOT_CONFIGURED: "configuration",
  E_EMAIL_SENDING_NOT_READY: "retryable",
  E_RECIPIENT_NOT_ALLOWED: "permanent",
  E_RECIPIENT_PLAN_RESTRICTED: "permanent",
  E_RECIPIENT_SUPPRESSED: "permanent",
  E_ACCOUNT_SUSPENDED: "configuration",
  E_CONTENT_TOO_LARGE: "permanent",
  E_DELIVERY_FAILED: "permanent",
  E_RATE_LIMIT_EXCEEDED: "retryable",
  E_DAILY_LIMIT_EXCEEDED: "quota",
  E_INTERNAL_SERVER_ERROR: "unknown",
  E_HEADER_NOT_ALLOWED: "permanent",
  E_HEADER_USE_API_FIELD: "permanent",
  E_HEADER_VALUE_INVALID: "permanent",
  E_HEADER_VALUE_TOO_LONG: "permanent",
  E_HEADER_NAME_INVALID: "permanent",
  E_HEADERS_TOO_LARGE: "permanent",
  E_HEADERS_TOO_MANY: "permanent",
};

const CODE_PATTERN = /^E_[A-Z0-9_]{1,60}$/;

/** Exported for tests: maps any thrown value to a code + fixed message, never the raw message. */
export function mapCloudflareError(error: unknown): EmailProviderError {
  if (error instanceof EmailProviderError) return error;
  const raw =
    error && typeof error === "object" && "code" in error
      ? (error as { code: unknown }).code
      : undefined;
  if (typeof raw === "string" && CODE_PATTERN.test(raw)) {
    return new EmailProviderError(
      raw.toLowerCase(),
      KNOWN_ERRORS[raw] ?? "Cloudflare Email Service rejected the message",
      CLASSIFICATION[raw] ?? "unknown",
    );
  }
  // No documented code: could be a network fault or timeout after acceptance. Outcome unknown.
  return new EmailProviderError(
    "cloudflare_send_failed",
    "Cloudflare Email Service send failed",
    "unknown",
  );
}

/**
 * Adapter for Cloudflare Email Service's Workers binding (`send_email`). `send()` resolving means
 * Cloudflare ACCEPTED the message and returned a `messageId`; it says nothing about inbox
 * delivery, so callers record `sent`, never `delivered`.
 */
export class CloudflareEmailProvider implements EmailProvider {
  constructor(private readonly binding: SendEmail) {}

  async send(message: RenderedEmail): Promise<EmailProviderResult> {
    try {
      const response = await this.binding.send({
        to: message.to.map(toBindingAddress),
        from: toBindingAddress(message.from),
        cc: message.cc.length > 0 ? message.cc.map(toBindingAddress) : undefined,
        bcc: message.bcc.length > 0 ? message.bcc.map(toBindingAddress) : undefined,
        replyTo: message.replyTo ? toBindingAddress(message.replyTo) : undefined,
        subject: message.subject,
        // An empty string is "no content" to the API; omit it rather than send a blank part.
        html: message.html || undefined,
        text: message.text || undefined,
      });
      const messageId = response?.messageId;
      if (typeof messageId !== "string" || messageId.length === 0) {
        throw new EmailProviderError(
          "invalid_provider_response",
          "Cloudflare accepted the send but returned no message id",
          "unknown",
        );
      }
      return { providerMessageId: messageId };
    } catch (error) {
      throw mapCloudflareError(error);
    }
  }
}
