import { describe, expect, it } from "vitest";
import {
  API_KEY_PRESETS,
  LEGACY_KEY_SCOPES,
  hasScopes,
  parseStoredScopes,
  serializeScopes,
} from "./scopes";
import { sendEmailRequestSchema } from "./emails";

describe("stored scope parsing (fails closed)", () => {
  it("treats missing metadata as the least-privilege sender preset, never admin", () => {
    expect(parseStoredScopes(null)).toEqual([...LEGACY_KEY_SCOPES]);
    expect(parseStoredScopes(undefined)).toEqual(["emails:send", "emails:status"]);
    expect(parseStoredScopes(null)).not.toContain("emails:content");
  });

  it("grants nothing for malformed or non-array metadata", () => {
    for (const raw of ["", "not json", '"emails:send"', '{"a":1}', "42", "null"]) {
      expect(parseStoredScopes(raw)).toEqual([]);
    }
  });

  it("ignores unknown or wrongly typed entries and de-duplicates", () => {
    expect(
      parseStoredScopes(JSON.stringify(["emails:send", "emails:*", "*", 7, null, "emails:send"])),
    ).toEqual(["emails:send"]);
    expect(parseStoredScopes("[]")).toEqual([]);
  });

  it("round-trips a preset", () => {
    for (const scopes of Object.values(API_KEY_PRESETS)) {
      expect(parseStoredScopes(serializeScopes(scopes)).sort()).toEqual([...scopes].sort());
    }
  });

  it("the sender preset cannot read, browse or administer anything", () => {
    const sender = API_KEY_PRESETS.sender;
    for (const forbidden of [
      "emails:read",
      "emails:content",
      "templates:read",
      "templates:write",
      "api-keys:read",
      "stats:read",
      "dev:reset",
    ] as const) {
      expect(sender).not.toContain(forbidden);
    }
  });

  it("hasScopes requires every scope and never matches an empty requirement", () => {
    expect(hasScopes(["emails:send"], ["emails:send"])).toBe(true);
    expect(hasScopes(["emails:send"], ["emails:send", "emails:read"])).toBe(false);
    expect(hasScopes(["emails:send"], [])).toBe(false);
  });
});

describe("sensitive message policy contract", () => {
  const base = { to: ["a@example.com"], subject: "Code", text: "123456" };

  it("accepts sensitive with a bounded lifetime", () => {
    expect(
      sendEmailRequestSchema.safeParse({ ...base, sensitive: true, expiresInSeconds: 600 }).success,
    ).toBe(true);
  });

  it("rejects out-of-range lifetimes and over-long sensitive lifetimes", () => {
    expect(sendEmailRequestSchema.safeParse({ ...base, expiresInSeconds: 5 }).success).toBe(false);
    expect(sendEmailRequestSchema.safeParse({ ...base, expiresInSeconds: 1.5 }).success).toBe(
      false,
    );
    expect(
      sendEmailRequestSchema.safeParse({ ...base, expiresInSeconds: 999_999_999 }).success,
    ).toBe(false);
    expect(
      sendEmailRequestSchema.safeParse({ ...base, sensitive: true, expiresInSeconds: 86_401 })
        .success,
    ).toBe(false);
    expect(sendEmailRequestSchema.safeParse({ ...base, expiresInSeconds: 86_401 }).success).toBe(
      true,
    );
  });

  it("stays backward compatible: both fields are optional", () => {
    expect(sendEmailRequestSchema.safeParse(base).success).toBe(true);
  });
});
