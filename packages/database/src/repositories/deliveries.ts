import type { DeliveryResult, RecipientDelivery } from "@andersseen/contracts";
import { iso } from "./sql";

export interface DeliveryEvent {
  providerMessageId: string;
  /** Used in memory to find which recipient it is; never stored. */
  recipient: string;
  result: DeliveryResult;
  code: string | null;
  occurredAt: Date;
}

export type RecordDeliveryResult =
  | { outcome: "applied" | "superseded"; emailId: string }
  /** No email has this identifier (yet): the event may have arrived before it was stored. */
  | { outcome: "unknown_message" }
  /** Two emails share the identifier, so the event cannot be attributed. */
  | { outcome: "ambiguous_message" }
  /** The address is not in the email, or its addresses were already erased. */
  | { outcome: "unknown_recipient"; emailId: string };

interface MatchRow {
  id: string;
  to_addresses: string;
  cc_addresses: string;
  bcc_addresses: string;
}

/** `Name <user@example.com>` and `user@example.com` are the same recipient. */
function bareAddress(address: string): string {
  return (/<([^<>]+)>\s*$/.exec(address)?.[1] ?? address).trim().toLowerCase();
}

function findRecipient(
  row: MatchRow,
  recipient: string,
): (Pick<RecipientDelivery, "field" | "position"> & { total: number }) | null {
  const all = (["to", "cc", "bcc"] as const).flatMap((field) =>
    (JSON.parse(row[`${field}_addresses`]) as string[]).map((address, position) => ({
      field,
      position,
      address: bareAddress(address),
    })),
  );
  // An address written twice receives one message: its first place stands for both.
  const found = all.find(({ address }) => address === bareAddress(recipient));
  if (!found) return null;
  const total = new Set(all.map(({ address }) => address)).size;
  return { field: found.field, position: found.position, total };
}

/**
 * Stores what one recipient's server did. The rules do not depend on the order of arrival, because
 * neither Cloudflare nor the queue promises one: a complaint always wins, a final result replaces
 * a deferral, the later of two final results wins, and a deferral never replaces a final result.
 * They also make a repeated event change nothing, so no list of past events is kept.
 */
export async function recordDelivery(
  db: D1Database,
  event: DeliveryEvent,
): Promise<RecordDeliveryResult> {
  const { results: matches } = await db
    .prepare(
      `SELECT id, to_addresses, cc_addresses, bcc_addresses
         FROM emails WHERE provider_message_id = ?1 LIMIT 2`,
    )
    .bind(event.providerMessageId)
    .all<MatchRow>();
  const [email] = matches;
  if (!email) return { outcome: "unknown_message" };
  if (matches.length > 1) return { outcome: "ambiguous_message" };

  const place = findRecipient(email, event.recipient);
  if (!place) return { outcome: "unknown_recipient", emailId: email.id };

  const stored = await db
    .prepare(
      `INSERT INTO email_deliveries
           (email_id, field, position, result, code, occurred_at, recipient_total)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
         ON CONFLICT (email_id, field, position) DO UPDATE
           SET result = excluded.result, code = excluded.code, occurred_at = excluded.occurred_at
         WHERE CASE
           WHEN result = 'complained' THEN 0
           WHEN excluded.result = 'complained' THEN 1
           WHEN excluded.result = 'deferred'
             THEN result = 'deferred' AND excluded.occurred_at > occurred_at
           ELSE result = 'deferred' OR excluded.occurred_at > occurred_at
         END`,
    )
    .bind(
      email.id,
      place.field,
      place.position,
      event.result,
      event.code,
      iso(event.occurredAt),
      place.total,
    )
    .run();
  return { outcome: stored.meta.changes ? "applied" : "superseded", emailId: email.id };
}
