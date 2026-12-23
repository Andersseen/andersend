import { parseStoredScopes } from "@andersseen/contracts";
import { listApiKeys } from "@andersseen/database";
import { Hono } from "hono";
import { parseLimit, resolveSendLimits } from "../lib/send-limits";
import { requireScope } from "../middleware/authorize";
import type { AppEnv } from "../types";

export const apiKeysRoute = new Hono<AppEnv>();

apiKeysRoute.get("/", requireScope("api-keys:read"), async (c) => {
  const keys = await listApiKeys(c.env.DB, c.get("projectId"));
  const limitsOf = (key: (typeof keys)[number]) => {
    const overrides = {
      requestsPerMinute: key.limit_requests_per_minute ?? null,
      emailsPerHour: key.limit_emails_per_hour ?? null,
      emailsPerDay: key.limit_emails_per_day ?? null,
    };
    const effective = resolveSendLimits(c.env, overrides);
    const of = (name: keyof typeof overrides) => ({
      limit: effective[name],
      overridden: parseLimit(overrides[name]) !== null,
    });
    return {
      requestsPerMinute: of("requestsPerMinute"),
      emailsPerHour: of("emailsPerHour"),
      emailsPerDay: of("emailsPerDay"),
    };
  };
  return c.json({
    data: keys.map((key) => ({
      id: key.id,
      projectId: key.project_id,
      name: key.name,
      prefix: key.prefix,
      scopes: parseStoredScopes(key.scopes),
      lastUsedAt: key.last_used_at,
      createdAt: key.created_at,
      revokedAt: key.revoked_at,
      sendLimits: limitsOf(key),
    })),
  });
});
