import { z } from "zod";

export const EMAIL_PROVIDERS = ["mock", "cloudflare"] as const;
export const emailProviderSchema = z.enum(EMAIL_PROVIDERS);
export type EmailProviderName = z.infer<typeof emailProviderSchema>;

/**
 * Configuration readiness only. None of these values claim that mail reaches an inbox:
 * `deliveryVerification` is always `not_verified` because only an independent test send (see
 * `pnpm email:smoke`) and an inbox check can establish that.
 */
export const healthReadinessSchema = z.object({
  configuration: z.enum(["valid", "invalid"]),
  /** Stable, non-sensitive issue codes such as `email_binding_missing`. */
  issues: z.array(z.string()),
  bindings: z.object({
    database: z.enum(["connected", "error"]),
    queue: z.enum(["present", "missing"]),
    email: z.enum(["present", "missing"]),
  }),
  senderPolicy: z.enum(["restricted", "unrestricted"]),
  deliveryVerification: z.literal("not_verified"),
});

export type HealthReadiness = z.infer<typeof healthReadinessSchema>;

export const healthResponseSchema = z.object({
  name: z.literal("andersend"),
  status: z.enum(["ok", "error"]),
  environment: z.string(),
  /** `invalid` when `EMAIL_PROVIDER` is not a recognised value; see `readiness.issues`. */
  provider: z.enum([...EMAIL_PROVIDERS, "invalid"]),
  timestamp: z.string(),
  database: z.enum(["connected", "error"]),
  /** Added after the first release; optional so older servers still parse. */
  readiness: healthReadinessSchema.optional(),
});

export type HealthResponse = z.infer<typeof healthResponseSchema>;
