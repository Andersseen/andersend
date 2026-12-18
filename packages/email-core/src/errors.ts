/**
 * What a provider failure tells us about whether the message may already have been accepted:
 *
 *  - `permanent`     the provider rejected the message; retrying cannot help.
 *  - `configuration` the deployment/account is not set up to send; retrying cannot help until an
 *                    operator fixes it (never retried automatically).
 *  - `retryable`     the provider DOCUMENTS or unambiguously signals that nothing was accepted and
 *                    that trying again later is appropriate. The only class that is auto-retried.
 *  - `unknown`       anything else (timeouts, network errors, 5xx, unrecognised codes, malformed
 *                    responses). The message may or may not have been accepted: never retried,
 *                    never reported as failed.
 */
export type ProviderErrorClass = "permanent" | "configuration" | "retryable" | "unknown";

export class EmailProviderError extends Error {
  readonly code: string;
  readonly classification: ProviderErrorClass;

  constructor(code: string, message: string, classification: ProviderErrorClass = "permanent") {
    super(message);
    this.name = "EmailProviderError";
    this.code = code;
    this.classification = classification;
  }
}
