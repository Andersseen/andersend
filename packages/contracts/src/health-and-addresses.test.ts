import { describe, expect, it } from "vitest";
import { API_ERROR_STATUS } from "./errors";
import { healthResponseSchema } from "./health";
import { emailAddressSchema, parseEmailAddress } from "./shared";

const legacyHealth = {
  name: "andersend",
  status: "ok",
  environment: "local",
  provider: "mock",
  timestamp: "2026-01-01T00:00:00Z",
  database: "connected",
};

describe("healthResponseSchema", () => {
  it("still parses the pre-readiness response shape (backward compatible)", () => {
    expect(healthResponseSchema.safeParse(legacyHealth).success).toBe(true);
  });

  it("parses readiness and only ever allows deliveryVerification=not_verified", () => {
    const readiness = {
      configuration: "valid",
      issues: [],
      bindings: { database: "connected", queue: "present", email: "present" },
      senderPolicy: "restricted",
      deliveryVerification: "not_verified",
    };
    expect(healthResponseSchema.safeParse({ ...legacyHealth, readiness }).success).toBe(true);
    expect(
      healthResponseSchema.safeParse({
        ...legacyHealth,
        readiness: { ...readiness, deliveryVerification: "verified" },
      }).success,
    ).toBe(false);
  });

  it("accepts provider=invalid and rejects unknown providers", () => {
    expect(healthResponseSchema.safeParse({ ...legacyHealth, provider: "invalid" }).success).toBe(
      true,
    );
    expect(healthResponseSchema.safeParse({ ...legacyHealth, provider: "resend" }).success).toBe(
      false,
    );
  });
});

describe("parseEmailAddress", () => {
  it("parses bare and display-name forms", () => {
    expect(parseEmailAddress("A@B.example")).toMatchObject({ name: null, email: "a@b.example" });
    expect(parseEmailAddress("  Andersend <No-Reply@Andersseen.dev> ")).toEqual({
      name: "Andersend",
      email: "no-reply@andersseen.dev",
      domain: "andersseen.dev",
    });
  });

  it.each([
    "",
    "plain",
    "a@b",
    "a@b.example, c@d.example",
    "Name <a@b.example",
    '"Quoted" <a@b.example>',
    "a@b.example\r\nBcc: x@y.example",
    "Na\nme <a@b.example>",
    "<a@b.example>",
  ])("rejects %j", (value) => {
    expect(parseEmailAddress(value)).toBeNull();
  });
});

describe("emailAddressSchema", () => {
  it.each([
    "Ana <ana@x.com>",
    "ana@x.com",
    "Pérez Ana <ana@x.com>",
    "Pérez, Ana <ana@x.com>",
    "a,b@x.com",
    "a@b@x.com",
    '"Ana" <ana@x.com>',
    "ana@x",
  ])("agrees with parseEmailAddress on %j", (value) => {
    expect(emailAddressSchema.safeParse(value).success).toBe(parseEmailAddress(value) !== null);
  });

  it("rejects control characters (header injection) but keeps valid forms", () => {
    expect(emailAddressSchema.safeParse("Andersend <no-reply@andersseen.dev>").success).toBe(true);
    expect(emailAddressSchema.safeParse("a@b.example\r\nBcc: x@y.example").success).toBe(false);
    expect(emailAddressSchema.safeParse("Na\nme <a@b.example>").success).toBe(false);
  });
});

describe("API error status map", () => {
  it("maps provider_unavailable to 503", () => {
    expect(API_ERROR_STATUS.provider_unavailable).toBe(503);
  });
});
