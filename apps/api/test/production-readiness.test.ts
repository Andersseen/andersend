import { DEV_API_KEY_PLAINTEXT, DEV_PROJECT_ID, getEmailById } from "@andersseen/database";
import { MockEmailProvider } from "@andersseen/email-core";
import { CloudflareEmailProvider } from "@andersseen/email-core/cloudflare";
import {
  createExecutionContext,
  createMessageBatch,
  waitOnExecutionContext,
} from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app";
import { resolveEmailConfig } from "../src/lib/config";
import {
  ProviderConfigurationError,
  createEmailProvider,
  successStatusFor,
} from "../src/lib/provider-factory";
import worker from "../src/index";
import { insertEmail } from "@andersseen/database";
import { readJson } from "./helpers";

const fakeEmailBinding = { send: vi.fn(async () => ({ messageId: "cf_test" })) };

/** Builds an env on top of the real test bindings (D1 + queue) with overrides. */
function makeEnv(overrides: Record<string, unknown>): Env {
  return { ...env, ...overrides } as unknown as Env;
}

const productionEnv = {
  ENVIRONMENT: "production",
  EMAIL_PROVIDER: "cloudflare",
  EMAIL: fakeEmailBinding,
  ALLOWED_SENDERS: "no-reply@andersseen.dev",
  DEFAULT_FROM: "Andersend <no-reply@andersseen.dev>",
};

describe("provider selection by environment", () => {
  it("local + mock is valid and deterministic", () => {
    const e = makeEnv({ ENVIRONMENT: "local", EMAIL_PROVIDER: "mock" });
    expect(resolveEmailConfig(e).valid).toBe(true);
    expect(createEmailProvider(e)).toBeInstanceOf(MockEmailProvider);
    expect(successStatusFor(e)).toBe("delivered");
  });

  it("test environment may use mock", () => {
    const e = makeEnv({ ENVIRONMENT: "test", EMAIL_PROVIDER: "mock" });
    expect(resolveEmailConfig(e).valid).toBe(true);
  });

  it("production + cloudflare + binding + allow-list is valid and reports sent, not delivered", () => {
    const e = makeEnv(productionEnv);
    expect(resolveEmailConfig(e)).toMatchObject({ valid: true, provider: "cloudflare" });
    expect(createEmailProvider(e)).toBeInstanceOf(CloudflareEmailProvider);
    expect(successStatusFor(e)).toBe("sent");
  });

  it("production rejects mock mode", () => {
    const e = makeEnv({ ...productionEnv, EMAIL_PROVIDER: "mock" });
    expect(resolveEmailConfig(e).issues).toContain("mock_provider_in_production");
    expect(() => createEmailProvider(e)).toThrow(ProviderConfigurationError);
  });

  it.each(["", "Cloudflare", "resend", "mock ", undefined])(
    "never falls back to mock for EMAIL_PROVIDER=%j",
    (value) => {
      const e = makeEnv({ ENVIRONMENT: "local", EMAIL_PROVIDER: value });
      const config = resolveEmailConfig(e);
      // "mock " is trimmed to a valid value; everything else is invalid.
      if (value === "mock ") {
        expect(config.valid).toBe(true);
      } else {
        expect(config.issues).toContain("email_provider_invalid");
        expect(() => createEmailProvider(e)).toThrow(ProviderConfigurationError);
      }
    },
  );

  it("cloudflare without the EMAIL binding fails with a safe error", () => {
    const e = makeEnv({ ...productionEnv, EMAIL: undefined });
    expect(resolveEmailConfig(e).issues).toContain("email_binding_missing");
    expect(() => createEmailProvider(e)).toThrow(/email_binding_missing/);
  });

  it("an unrecognised ENVIRONMENT is treated as production", () => {
    const e = makeEnv({ ENVIRONMENT: "prod", EMAIL_PROVIDER: "mock" });
    const config = resolveEmailConfig(e);
    expect(config.production).toBe(true);
    expect(config.issues).toEqual(
      expect.arrayContaining(["environment_invalid", "mock_provider_in_production"]),
    );
  });

  it("production requires a sender allow-list that contains the default sender", () => {
    expect(resolveEmailConfig(makeEnv({ ...productionEnv, ALLOWED_SENDERS: "" })).issues).toContain(
      "sender_policy_missing_in_production",
    );
    expect(
      resolveEmailConfig(makeEnv({ ...productionEnv, ALLOWED_SENDERS: "x@example.com" })).issues,
    ).toContain("default_from_not_allowed");
    expect(
      resolveEmailConfig(makeEnv({ ...productionEnv, ALLOWED_SENDERS: "bogus" })).issues,
    ).toContain("allowed_senders_invalid");
  });
});

describe("GET /health readiness", () => {
  it("is backward compatible and never claims delivery", async () => {
    const app = createApp();
    const response = await app.request("/health", {}, makeEnv({ ENVIRONMENT: "local" }));
    const body = await readJson(response);
    expect(response.status).toBe(200);
    expect(body).toMatchObject({ name: "andersend", status: "ok", provider: "mock" });
    expect(body.readiness).toMatchObject({
      configuration: "valid",
      issues: [],
      bindings: { database: "connected", queue: "present" },
      deliveryVerification: "not_verified",
    });
  });

  it("returns 503 with issue codes but no binding internals for invalid production config", async () => {
    const app = createApp();
    const response = await app.request(
      "/health",
      {},
      makeEnv({ ...productionEnv, EMAIL_PROVIDER: "mock", EMAIL: undefined }),
    );
    const body = await readJson(response);
    expect(response.status).toBe(503);
    expect(body.status).toBe("error");
    expect(body.readiness.issues).toContain("mock_provider_in_production");
    expect(JSON.stringify(body)).not.toContain("cf_test");
    expect(JSON.stringify(body)).not.toContain("allowed_sender");
  });

  it("reports an invalid provider explicitly", async () => {
    const app = createApp();
    const response = await app.request("/health", {}, makeEnv({ EMAIL_PROVIDER: "resend" }));
    const body = await readJson(response);
    expect(body.provider).toBe("invalid");
    expect(response.status).toBe(503);
  });
});

describe("POST /v1/emails sender policy and fail-closed behaviour", () => {
  function post(body: unknown, e: Env) {
    return createApp().request(
      "/v1/emails",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${DEV_API_KEY_PLAINTEXT}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      },
      e,
      createExecutionContext(),
    );
  }
  const base = { to: ["a@example.com"], subject: "Hi", text: "Hi" };
  const restricted = makeEnv({
    ENVIRONMENT: "local",
    EMAIL_PROVIDER: "mock",
    ALLOWED_SENDERS: "no-reply@andersseen.dev",
    DEFAULT_FROM: "",
  });

  it("accepts the allowed sender in display-name form", async () => {
    const response = await post(
      { ...base, from: "Andersend <no-reply@andersseen.dev>" },
      restricted,
    );
    expect(response.status).toBe(202);
  });

  it("uses the default sender when none is given", async () => {
    const e = makeEnv({ ...restricted, DEFAULT_FROM: "Andersend <no-reply@andersseen.dev>" });
    const response = await post(base, e);
    expect(response.status).toBe(202);
    const { id } = await readJson(response);
    const stored = await getEmailById(env.DB, DEV_PROJECT_ID, id);
    expect(stored?.from).toBe("Andersend <no-reply@andersseen.dev>");
  });

  it("rejects an unauthorised sender with 403 before queueing", async () => {
    const send = vi.spyOn(env.EMAIL_QUEUE, "send");
    const e = makeEnv({ ...restricted, EMAIL_QUEUE: { send } });
    const response = await post({ ...base, from: "Evil <evil@example.com>" }, e);
    expect(response.status).toBe(403);
    expect(send).not.toHaveBeenCalled();
    expect(JSON.stringify(await readJson(response))).not.toContain("andersseen.dev");
  });

  it("rejects header injection in from", async () => {
    const response = await post({ ...base, from: "a@b.example\r\nBcc: v@example.com" }, restricted);
    expect(response.status).toBe(422);
  });

  it("returns 503 and queues nothing when provider configuration is invalid", async () => {
    const send = vi.fn();
    const e = makeEnv({ ENVIRONMENT: "local", EMAIL_PROVIDER: "resend", EMAIL_QUEUE: { send } });
    const response = await post(base, e);
    expect(response.status).toBe(503);
    expect((await readJson(response)).error.code).toBe("provider_unavailable");
    expect(send).not.toHaveBeenCalled();
  });

  it("keeps unrestricted local development behaviour", async () => {
    const e = makeEnv({ ENVIRONMENT: "local", EMAIL_PROVIDER: "mock", ALLOWED_SENDERS: "" });
    expect((await post({ ...base, from: "Anyone <x@example.org>" }, e)).status).toBe(202);
  });
});

describe("queue consumer with invalid configuration", () => {
  it("fails the email with a safe code instead of mock-sending it", async () => {
    const email = await insertEmail(env.DB, {
      projectId: DEV_PROJECT_ID,
      from: "Andersend <no-reply@andersseen.dev>",
      to: ["misconfig@example.com"],
      subject: "x",
      html: "<p>x</p>",
      text: "x",
    });
    const batch = createMessageBatch("andersend-emails", [
      {
        id: "m1",
        timestamp: new Date(),
        attempts: 1,
        body: { emailId: email.id, projectId: DEV_PROJECT_ID },
      },
    ]);
    const ctx = createExecutionContext();
    await worker.queue(batch, makeEnv({ ENVIRONMENT: "production", EMAIL_PROVIDER: "mock" }), ctx);
    await waitOnExecutionContext(ctx);

    const updated = await getEmailById(env.DB, DEV_PROJECT_ID, email.id);
    expect(updated?.status).toBe("failed");
    expect(updated?.errorCode).toBe("provider_misconfigured");
    expect(updated?.providerMessageId).toBeNull();
  });
});
