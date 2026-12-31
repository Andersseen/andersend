import { z } from "zod";

/**
 * What the recipient's mail server did with the message, as reported by the provider:
 *  - deferred    not accepted yet; the provider keeps trying
 *  - delivered   accepted by the server (it may still be in the spam folder)
 *  - bounced     returned by the server
 *  - failed      the provider gave up
 *  - rejected    the provider refused to send it to this recipient
 *  - complained  the recipient marked it as spam
 */
export const DELIVERY_RESULTS = [
  "deferred",
  "delivered",
  "bounced",
  "failed",
  "rejected",
  "complained",
] as const;

export const deliveryResultSchema = z.enum(DELIVERY_RESULTS);

export type DeliveryResult = z.infer<typeof deliveryResultSchema>;

/**
 * All recipients in one word:
 *  - pending       only deferrals so far
 *  - delivered     every recipient's server accepted it
 *  - not_delivered no recipient's server accepted it, and nothing else will be tried
 *  - partial       some have a final result and it is not the same for all
 *  - complained    at least one recipient marked it as spam
 */
export const DELIVERY_SUMMARIES = [
  "pending",
  "delivered",
  "not_delivered",
  "partial",
  "complained",
] as const;

export const deliverySummarySchema = z.enum(DELIVERY_SUMMARIES);

export type DeliverySummary = z.infer<typeof deliverySummarySchema>;

export const recipientDeliverySchema = z.object({
  /** Which recipient: `field` and `position` (from 0) in the message, never the address. */
  field: z.enum(["to", "cc", "bcc"]),
  position: z.number().int().min(0),
  result: deliveryResultSchema,
  /** SMTP status such as `5.1.1`. */
  code: z.string().nullable(),
  at: z.string(),
});

export type RecipientDelivery = z.infer<typeof recipientDeliverySchema>;

export const emailDeliverySchema = z.object({
  summary: deliverySummarySchema,
  /** Only recipients with news. */
  recipients: z.array(recipientDeliverySchema),
});

export type EmailDelivery = z.infer<typeof emailDeliverySchema>;

/** `recipientTotal` counts every address of the message, with news or without. */
export function summarizeDelivery(
  results: readonly DeliveryResult[],
  recipientTotal: number,
): DeliverySummary {
  if (results.includes("complained")) return "complained";
  const accepted = results.filter((result) => result === "delivered").length;
  const final = results.filter((result) => result !== "deferred").length;
  if (final === 0) return "pending";
  if (accepted >= recipientTotal) return "delivered";
  if (accepted === 0 && final >= recipientTotal) return "not_delivered";
  return "partial";
}
