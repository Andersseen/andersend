import type { EmailEvent } from "@andersseen/contracts";
import { formatDateTime } from "./format";

/** Says why an email is waiting and when it will be tried again, for the event timeline. */
export function retryNote(event: Pick<EmailEvent, "type" | "payload">): string | null {
  const retryAt = event.payload?.["retryAt"];
  if (event.type !== "retry_scheduled" || typeof retryAt !== "string") return null;
  const next = `Next try: ${formatDateTime(retryAt)}.`;
  return event.payload?.["code"] === "e_daily_limit_exceeded"
    ? `Cloudflare's daily sending quota is spent. It is tried every hour for up to 48 hours. ${next}`
    : next;
}
