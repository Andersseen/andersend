import { EmailProviderError, MockEmailProvider, type EmailProvider } from "@andersseen/email-core";
import { CloudflareEmailProvider } from "@andersseen/email-core/cloudflare";
import { resolveEmailConfig } from "./config";

/**
 * Raised when the deployment's email configuration is unsafe or incomplete. The message names
 * only stable issue codes (never binding internals or values), so it is safe to log.
 */
export class ProviderConfigurationError extends Error {
  readonly issues: string[];
  constructor(issues: string[]) {
    super(`Email configuration invalid: ${issues.join(", ")}`);
    this.name = "ProviderConfigurationError";
    this.issues = issues;
  }
}

/** Kept for callers that only need the raw configured name (e.g. diagnostics). */
export function readEmailProvider(env: Env): string {
  return env.EMAIL_PROVIDER;
}

/**
 * Fail-closed provider selection: there is no fallback. An unrecognised provider, mock mode in
 * production, or a missing `EMAIL` binding throws instead of quietly degrading to the mock.
 */
export function createEmailProvider(env: Env): EmailProvider {
  const config = resolveEmailConfig(env);
  if (!config.valid || !config.provider) throw new ProviderConfigurationError(config.issues);
  return config.provider === "cloudflare"
    ? new CloudflareEmailProvider(env.EMAIL)
    : new MockEmailProvider();
}

/** Provider used by the queue consumer when configuration is invalid: every send fails visibly. */
export class MisconfiguredEmailProvider implements EmailProvider {
  async send(): Promise<never> {
    throw new EmailProviderError(
      "provider_misconfigured",
      "Email provider is not configured correctly; see /health readiness issues",
      "configuration",
    );
  }
}

/**
 * Mock mode marks emails `delivered` directly; a real provider only confirms acceptance (`sent`).
 * `delivered` is never produced for a real provider: that needs independent confirmation.
 */
export function successStatusFor(env: Env): "sent" | "delivered" {
  return resolveEmailConfig(env).provider === "mock" ? "delivered" : "sent";
}
