import { z } from "zod";
import { emailDeliverySchema } from "./delivery";
import { emailStatusSchema } from "./email-status";
import { paginatedResponseSchema, paginationQuerySchema } from "./pagination";
import {
  emailAddressSchema,
  slugSchema,
  storedEmailAddressSchema,
  subjectProblem,
  templateVariablesSchema,
} from "./shared";

export const MIN_EXPIRES_IN_SECONDS = 30;
export const MAX_EXPIRES_IN_SECONDS = 7 * 24 * 60 * 60;
export const MAX_SENSITIVE_EXPIRES_IN_SECONDS = 24 * 60 * 60;
export const DEFAULT_SENSITIVE_EXPIRES_IN_SECONDS = 15 * 60;

/** Cloudflare's limit for `to`, `cc` and `bcc` combined. */
export const MAX_RECIPIENTS = 50;

/** Strict: an unsupported field such as `attachments` is an error, never silently dropped. */
export const sendEmailRequestSchema = z
  .strictObject({
    from: emailAddressSchema.optional(),
    to: z.array(emailAddressSchema).min(1).max(MAX_RECIPIENTS),
    cc: z.array(emailAddressSchema).max(MAX_RECIPIENTS).optional(),
    bcc: z.array(emailAddressSchema).max(MAX_RECIPIENTS).optional(),
    replyTo: emailAddressSchema.optional(),
    subject: z
      .string()
      .trim()
      .superRefine((value, ctx) => {
        const problem = subjectProblem(value);
        if (problem) ctx.addIssue({ code: "custom", message: problem });
      })
      .optional(),
    template: slugSchema.optional(),
    variables: templateVariablesSchema.optional(),
    html: z.string().max(500_000).optional(),
    text: z.string().max(500_000).optional(),
    /**
     * Declares that the message carries secrets (one-time codes, recovery/verification links,
     * confidential notices). Sensitive messages are never readable through the API, keep no
     * template variables, expire, and have their content erased as soon as delivery is settled.
     * There is NO automatic detection: the consumer must say so.
     */
    sensitive: z.boolean().optional(),
    /**
     * The message must not be sent after this many seconds from acceptance (bounded). Defaults to
     * 15 minutes for sensitive messages; no expiry for other messages when omitted.
     */
    expiresInSeconds: z
      .number()
      .int()
      .min(MIN_EXPIRES_IN_SECONDS)
      .max(MAX_EXPIRES_IN_SECONDS)
      .optional(),
  })
  .refine(
    (value) =>
      !value.sensitive || (value.expiresInSeconds ?? 0) <= MAX_SENSITIVE_EXPIRES_IN_SECONDS,
    {
      message: `Sensitive messages may not expire later than ${MAX_SENSITIVE_EXPIRES_IN_SECONDS} seconds`,
      path: ["expiresInSeconds"],
    },
  )
  .refine(
    ({ to, cc, bcc }) => to.length + (cc?.length ?? 0) + (bcc?.length ?? 0) <= MAX_RECIPIENTS,
    { message: `At most ${MAX_RECIPIENTS} recipients in to, cc and bcc combined`, path: ["to"] },
  )
  .refine((value) => Boolean(value.template) || Boolean(value.subject), {
    message: "Either `template` or `subject` must be provided",
    path: ["subject"],
  })
  .refine((value) => Boolean(value.template) || Boolean(value.html) || Boolean(value.text), {
    message: "Either `template` or `html`/`text` content must be provided",
    path: ["html"],
  });

export type SendEmailRequest = z.infer<typeof sendEmailRequestSchema>;

export const sendEmailAcceptedResponseSchema = z.object({
  id: z.string(),
  status: emailStatusSchema,
});

export type SendEmailAcceptedResponse = z.infer<typeof sendEmailAcceptedResponseSchema>;

/**
 * What happened to the stored message content:
 *  - stored     body/subject/variables are still held (non-sensitive messages only readable with `emails:content`)
 *  - sensitive  the message is sensitive: its content is never exposed through the API
 *  - purged     the content was erased (after delivery settled, expiry or retention); metadata remains
 */
export const emailContentStateSchema = z.enum(["stored", "sensitive", "purged"]);

export type EmailContentState = z.infer<typeof emailContentStateSchema>;

/**
 * Operational metadata of a message. Contains NO body, NO template variables and NO idempotency
 * key. `subject` is `null` when it is not available (sensitive message or purged content).
 */
export const emailResponseSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  providerMessageId: z.string().nullable(),
  from: storedEmailAddressSchema,
  to: z.array(storedEmailAddressSchema),
  cc: z.array(storedEmailAddressSchema),
  bcc: z.array(storedEmailAddressSchema),
  replyTo: storedEmailAddressSchema.nullable(),
  subject: z.string().nullable(),
  templateId: z.string().nullable(),
  templateSlug: z.string().nullable(),
  status: emailStatusSchema,
  sensitive: z.boolean(),
  contentState: emailContentStateSchema,
  /** The message may not be sent after this instant. */
  expiresAt: z.string().nullable(),
  errorCode: z.string().nullable(),
  errorMessage: z.string().nullable(),
  queuedAt: z.string().nullable(),
  sentAt: z.string().nullable(),
  deliveredAt: z.string().nullable(),
  failedAt: z.string().nullable(),
  /**
   * What happened after the provider accepted it; `status` does not change with it. `null` = no
   * news (yet). Absent from an API older than this field.
   */
  delivery: emailDeliverySchema.nullable().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type EmailResponse = z.infer<typeof emailResponseSchema>;

/** Narrow projection for `emails:status`: lifecycle only, no recipients, subject or content. */
export const emailStatusResponseSchema = z.object({
  id: z.string(),
  status: emailStatusSchema,
  sensitive: z.boolean(),
  expiresAt: z.string().nullable(),
  errorCode: z.string().nullable(),
  queuedAt: z.string().nullable(),
  sentAt: z.string().nullable(),
  deliveredAt: z.string().nullable(),
  failedAt: z.string().nullable(),
  /**
   * What happened after the provider accepted it; `status` does not change with it. `null` = no
   * news (yet). Absent from an API older than this field.
   */
  delivery: emailDeliverySchema.nullable().optional(),
  updatedAt: z.string(),
});

export type EmailStatusResponse = z.infer<typeof emailStatusResponseSchema>;

/**
 * Stored content of a NON-sensitive message (`emails:content`). For sensitive or purged messages
 * every content field is `null` and `contentState` says why.
 */
export const emailContentResponseSchema = z.object({
  id: z.string(),
  contentState: emailContentStateSchema,
  subject: z.string().nullable(),
  html: z.string().nullable(),
  text: z.string().nullable(),
  variables: templateVariablesSchema.nullable(),
  idempotencyKey: z.string().nullable(),
});

export type EmailContentResponse = z.infer<typeof emailContentResponseSchema>;

export const emailListQuerySchema = paginationQuerySchema.extend({
  status: emailStatusSchema.optional(),
  to: z.string().trim().min(1).optional(),
  template: slugSchema.optional(),
  q: z.string().trim().min(1).max(200).optional(),
});

export type EmailListQuery = z.infer<typeof emailListQuerySchema>;

export const emailListResponseSchema = paginatedResponseSchema(emailResponseSchema);

export type EmailListResponse = z.infer<typeof emailListResponseSchema>;
