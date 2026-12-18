import { describe, expect, it } from "vitest";
import { createSenderPolicy, parseAllowedSenders } from "./sender-policy";

describe("createSenderPolicy", () => {
  it("is unrestricted but still rejects malformed senders when nothing is configured", () => {
    const policy = createSenderPolicy("");
    expect(policy.restricted).toBe(false);
    expect(policy.evaluate("Andersend <no-reply@andersseen.dev>").allowed).toBe(true);
    expect(policy.evaluate("not an address")).toEqual({ allowed: false, reason: "malformed" });
  });

  it("allows configured addresses, including display-name form and different case", () => {
    const policy = createSenderPolicy("no-reply@andersseen.dev");
    expect(policy.restricted).toBe(true);
    expect(policy.evaluate("Andersend <No-Reply@Andersseen.dev>")).toEqual({
      allowed: true,
      email: "no-reply@andersseen.dev",
    });
    expect(policy.evaluate("other@andersseen.dev")).toEqual({
      allowed: false,
      reason: "not_allowed",
    });
  });

  it("allows whole domains via @domain entries but not subdomains", () => {
    const policy = createSenderPolicy("@andersseen.dev, a@b.example");
    expect(policy.evaluate("x@andersseen.dev").allowed).toBe(true);
    expect(policy.evaluate("a@b.example").allowed).toBe(true);
    expect(policy.evaluate("x@sub.andersseen.dev").allowed).toBe(false);
  });

  it("does not let a display name smuggle in an allowed address", () => {
    const policy = createSenderPolicy("no-reply@andersseen.dev");
    expect(policy.evaluate("no-reply@andersseen.dev <evil@example.com>").allowed).toBe(false);
    expect(policy.evaluate("Evil <evil@example.com>").allowed).toBe(false);
  });

  it("rejects header injection attempts", () => {
    const policy = createSenderPolicy("");
    expect(policy.evaluate("a@b.example\r\nBcc: victim@example.com").allowed).toBe(false);
    expect(policy.evaluate("Name\nBcc: x@y.example <a@b.example>").allowed).toBe(false);
  });
});

describe("parseAllowedSenders", () => {
  it("reports malformed entries instead of silently dropping them", () => {
    const parsed = parseAllowedSenders("ok@example.com, nonsense, @bad");
    expect([...parsed.addresses]).toEqual(["ok@example.com"]);
    expect(parsed.invalid).toEqual(["nonsense", "@bad"]);
  });
});
