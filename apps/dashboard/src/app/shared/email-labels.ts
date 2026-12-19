import type { EmailResponse } from "@andersseen/contracts";

/** Human label for an email's subject that never needs (or reveals) protected content. */
export function emailSubjectLabel(
  email: Pick<EmailResponse, "subject" | "sensitive" | "contentState">,
): string {
  if (email.sensitive) return "Sensitive message";
  if (email.contentState === "purged") return "Content removed";
  return email.subject || "(no subject)";
}
