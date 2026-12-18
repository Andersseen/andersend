import { describe, expect, it } from "vitest";
import { isValidIdempotencyKey } from "./idempotency";

describe("isValidIdempotencyKey", () => {
  it("accepts uuids and typical keys", () => {
    expect(isValidIdempotencyKey("3f2b8f0e-9c1d-4a5b-8d7e-0123456789ab")).toBe(true);
    expect(isValidIdempotencyKey("contact-form:42")).toBe(true);
    expect(isValidIdempotencyKey("a".repeat(255))).toBe(true);
  });

  it("rejects empty, blank, oversized, spaced, control and non-ascii values", () => {
    for (const bad of ["", " ", "a b", "a".repeat(256), "a\nb", "clé", 42, undefined]) {
      expect(isValidIdempotencyKey(bad)).toBe(false);
    }
  });
});
