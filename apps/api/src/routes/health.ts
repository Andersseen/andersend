import type { HealthResponse } from "@andersseen/contracts";
import { Hono } from "hono";
import { resolveEmailConfig } from "../lib/config";
import type { AppEnv } from "../types";

export const healthRoute = new Hono<AppEnv>();

/**
 * Reports availability and CONFIGURATION readiness only. A 200 here never means an email has
 * reached an inbox; `readiness.deliveryVerification` is always `not_verified`.
 */
healthRoute.get("/", async (c) => {
  let database: HealthResponse["database"] = "connected";
  try {
    await c.env.DB.prepare("SELECT 1").first();
  } catch {
    database = "error";
  }

  const config = resolveEmailConfig(c.env);
  const healthy = database === "connected" && config.valid;

  const body: HealthResponse = {
    name: "andersend",
    status: healthy ? "ok" : "error",
    environment: String(c.env.ENVIRONMENT),
    provider: config.provider ?? "invalid",
    timestamp: new Date().toISOString(),
    database,
    readiness: {
      configuration: config.valid ? "valid" : "invalid",
      issues: config.issues,
      bindings: {
        database,
        queue: config.bindings.queue ? "present" : "missing",
        email: config.bindings.email ? "present" : "missing",
      },
      senderPolicy: config.senderPolicy.restricted ? "restricted" : "unrestricted",
      deliveryVerification: "not_verified",
    },
  };

  return c.json(body, healthy ? 200 : 503);
});
