import { z } from "zod";
import { apiScopeSchema } from "./scopes";

const sendLimitSchema = z.object({
  /** The effective value the API enforces for this key. */
  limit: z.number().int().min(1),
  /** True when set on this key; false when it is the deployment default. */
  overridden: z.boolean(),
});

/** Per-key sending limits (the project-wide daily aggregate applies on top of these). */
export const apiKeySendLimitsSchema = z.object({
  requestsPerMinute: sendLimitSchema,
  emailsPerHour: sendLimitSchema,
  emailsPerDay: sendLimitSchema,
});

export type ApiKeySendLimits = z.infer<typeof apiKeySendLimitsSchema>;

export const apiKeySchema = z.object({
  id: z.string(),
  projectId: z.string(),
  name: z.string(),
  prefix: z.string(),
  scopes: z.array(apiScopeSchema),
  lastUsedAt: z.string().nullable(),
  createdAt: z.string(),
  revokedAt: z.string().nullable(),
  /** Added later; optional so responses from older servers still parse. */
  sendLimits: apiKeySendLimitsSchema.optional(),
});

export type ApiKey = z.infer<typeof apiKeySchema>;

export const apiKeyListResponseSchema = z.object({
  data: z.array(apiKeySchema),
});

export type ApiKeyListResponse = z.infer<typeof apiKeyListResponseSchema>;
