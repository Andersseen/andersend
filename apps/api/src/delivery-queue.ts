import { deliveryResultSchema } from "@andersseen/contracts";
import { recordDelivery } from "@andersseen/database";
import { z } from "zod";
import { safeErrorName } from "./lib/safe-log";

/** Receives Cloudflare's delivery events (see wrangler.jsonc and docs/deployment.md). */
export const DELIVERY_QUEUE = "andersend-delivery-events";

const TYPE_PREFIX = "cf.email.sending.message.";

/**
 * An event can arrive before the send that caused it has stored its identifier, so an unknown one
 * is looked up again for about five minutes. Emails of the domain that Andersend did not send are
 * dropped the same way.
 */
const UNKNOWN_MESSAGE_TRIES = 6;
const UNKNOWN_MESSAGE_DELAY_SECONDS = 60;

/** Only what is needed: the subject and the server's reply are never read, stored or logged. */
const deliveryEventSchema = z.object({
  type: z
    .string()
    .startsWith(TYPE_PREFIX)
    .transform((type) => type.slice(TYPE_PREFIX.length))
    .pipe(deliveryResultSchema),
  metadata: z.object({ eventTimestamp: z.iso.datetime({ offset: true }) }),
  payload: z.object({
    eventId: z.string().max(100),
    messageId: z.string().min(1),
    recipient: z.string().min(1),
    delivery: z
      .object({ smtpStatusCode: z.unknown(), smtpEnhancedStatusCode: z.unknown() })
      .partial()
      .optional(),
  }),
});

type SmtpStatus = z.infer<typeof deliveryEventSchema>["payload"]["delivery"];

/** `5.1.1`, or `550` when there is no detailed code. Any other text is not a code. */
function statusCode(delivery: SmtpStatus): string | null {
  const detailed = String(delivery?.smtpEnhancedStatusCode ?? "");
  if (/^[245]\.\d{1,3}\.\d{1,3}$/.test(detailed)) return detailed;
  const basic = String(delivery?.smtpStatusCode ?? "");
  return /^[245]\d\d$/.test(basic) ? basic : null;
}

/** Logs carry ids, the result and the code: never the address, the subject or the server's reply. */
function log(level: "info" | "warn" | "error", message: string, fields: Record<string, unknown>) {
  console[level === "info" ? "log" : level](JSON.stringify({ level, message, ...fields }));
}

export async function handleDeliveryBatch(batch: MessageBatch<unknown>, env: Env): Promise<void> {
  for (const message of batch.messages) {
    const parsed = deliveryEventSchema.safeParse(message.body);
    if (!parsed.success) {
      log("warn", "Dropping an unexpected delivery event", { queueMessageId: message.id });
      message.ack();
      continue;
    }

    const { type: result, metadata, payload } = parsed.data;
    const code = statusCode(payload.delivery);
    const context = { eventId: payload.eventId, result, code, attempt: message.attempts };
    try {
      const recorded = await recordDelivery(env.DB, {
        providerMessageId: payload.messageId,
        recipient: payload.recipient,
        result,
        code,
        occurredAt: new Date(metadata.eventTimestamp),
      });
      if (recorded.outcome === "unknown_message" && message.attempts < UNKNOWN_MESSAGE_TRIES) {
        message.retry({ delaySeconds: UNKNOWN_MESSAGE_DELAY_SECONDS });
        continue;
      }
      const known = recorded.outcome === "applied" || recorded.outcome === "superseded";
      log(known ? "info" : "warn", known ? "Delivery event" : "Dropping a delivery event", {
        ...context,
        ...recorded,
      });
      message.ack();
    } catch (error) {
      log("error", "Storage error on a delivery event, will retry", {
        ...context,
        errorName: safeErrorName(error),
      });
      message.retry({ delaySeconds: Math.min(300, 15 * 2 ** Math.max(0, message.attempts - 1)) });
    }
  }
}
