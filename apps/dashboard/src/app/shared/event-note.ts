import type { EmailEvent } from "@andersseen/contracts";
import { formatDateTime } from "./format";

const QUOTA_CODE = "e_daily_limit_exceeded";
/** How long an email waits before trying again when the daily quota is spent. */
const QUOTA_WAIT_MS = 60 * 60_000;

/** Says why an email is waiting, or why it stopped waiting, for the event timeline. */
export function eventNote(
  event: Pick<EmailEvent, "type" | "payload" | "createdAt">,
  expiresAt: string | null = null,
): string | null {
  const quota = event.payload?.["code"] === QUOTA_CODE;

  if (event.type === "failed" && quota) {
    const nextTry = Date.parse(event.createdAt) + QUOTA_WAIT_MS;
    return expiresAt !== null && nextTry >= Date.parse(expiresAt)
      ? "Cloudflare's daily sending quota was spent and the email would expire before the next try, one hour later. It was not sent."
      : "Cloudflare's daily sending quota was still spent after 48 hours of tries. It was not sent.";
  }

  const retryAt = event.payload?.["retryAt"];
  if (event.type !== "retry_scheduled" || typeof retryAt !== "string") return null;
  const next = `Next try: ${formatDateTime(retryAt)}.`;
  return quota
    ? `Cloudflare's daily sending quota is spent. It is tried every hour for up to 48 hours. ${next}`
    : next;
}
