import { describe, expect, it, vi } from "vitest";
import { EmailProviderError } from "../errors";
import type { RenderedEmail } from "../provider";
import { CloudflareEmailProvider, mapCloudflareError } from "./cloudflare-provider";

const message: RenderedEmail = {
  from: "Andersend <no-reply@andersseen.dev>",
  to: ["Ana Perez <ana@example.com>", "bob@example.com"],
  cc: [],
  bcc: ["audit@example.com"],
  replyTo: "Support <help@andersseen.dev>",
  subject: "Hello",
  html: "<p>Hi</p>",
  text: "Hi",
};

function fakeBinding(impl: (arg: unknown) => unknown) {
  const send = vi.fn(async (arg: unknown) => impl(arg));
  return { binding: { send } as unknown as SendEmail, send };
}

describe("CloudflareEmailProvider", () => {
  it("sends structured addresses, both bodies, reply-to and returns the messageId", async () => {
    const { binding, send } = fakeBinding(() => ({ messageId: "cf_123" }));
    const result = await new CloudflareEmailProvider(binding).send(message);

    expect(result).toEqual({ providerMessageId: "cf_123" });
    expect(send).toHaveBeenCalledWith({
      to: [{ name: "Ana Perez", email: "ana@example.com" }, "bob@example.com"],
      from: { name: "Andersend", email: "no-reply@andersseen.dev" },
      cc: undefined,
      bcc: ["audit@example.com"],
      replyTo: { name: "Support", email: "help@andersseen.dev" },
      subject: "Hello",
      html: "<p>Hi</p>",
      text: "Hi",
    });
  });

  it("supports text-only messages and a bare sender", async () => {
    const { binding, send } = fakeBinding(() => ({ messageId: "cf_1" }));
    await new CloudflareEmailProvider(binding).send({
      ...message,
      from: "no-reply@andersseen.dev",
      replyTo: null,
      html: "",
    });
    const arg = send.mock.calls[0]![0] as Record<string, unknown>;
    expect(arg.from).toBe("no-reply@andersseen.dev");
    expect(arg.html).toBeUndefined();
    expect(arg.replyTo).toBeUndefined();
    expect(arg.text).toBe("Hi");
  });

  it("refuses malformed or injected addresses without calling the binding", async () => {
    const { binding, send } = fakeBinding(() => ({ messageId: "x" }));
    const provider = new CloudflareEmailProvider(binding);
    await expect(
      provider.send({ ...message, from: "a@b.example\r\nBcc: v@example.com" }),
    ).rejects.toMatchObject({ code: "invalid_address" });
    await expect(provider.send({ ...message, to: ["nope"] })).rejects.toMatchObject({
      code: "invalid_address",
    });
    expect(send).not.toHaveBeenCalled();
  });

  it("maps documented Cloudflare error codes to safe fixed messages", async () => {
    const { binding } = fakeBinding(() => {
      throw Object.assign(new Error("recipient ana@example.com is suppressed"), {
        code: "E_RECIPIENT_SUPPRESSED",
      });
    });
    const error = await new CloudflareEmailProvider(binding).send(message).catch((e) => e);
    expect(error).toBeInstanceOf(EmailProviderError);
    expect(error.code).toBe("e_recipient_suppressed");
    expect(error.message).not.toContain("ana@example.com");
  });

  it("falls back to a generic error for unknown or unsafe errors", () => {
    const unsafe = mapCloudflareError(Object.assign(new Error("secret"), { code: "weird code!" }));
    expect(unsafe).toMatchObject({ code: "cloudflare_send_failed" });
    expect(unsafe.message).not.toContain("secret");
    expect(mapCloudflareError(new TypeError("to is required")).code).toBe("cloudflare_send_failed");
    expect(mapCloudflareError("boom").code).toBe("cloudflare_send_failed");
    expect(mapCloudflareError({ code: "E_NEW_THING" }).code).toBe("e_new_thing");
  });

  it("classifies errors by replay safety; anything undocumented is unknown (never retried)", () => {
    const classify = (code: string) => mapCloudflareError({ code }).classification;
    expect(classify("E_VALIDATION_ERROR")).toBe("permanent");
    expect(classify("E_RECIPIENT_SUPPRESSED")).toBe("permanent");
    expect(classify("E_DELIVERY_FAILED")).toBe("permanent");
    expect(classify("E_SENDER_DOMAIN_NOT_AVAILABLE")).toBe("configuration");
    expect(classify("E_ACCOUNT_SUSPENDED")).toBe("configuration");
    // The only codes Cloudflare documents as "try again later" without having accepted the mail.
    expect(classify("E_EMAIL_SENDING_NOT_READY")).toBe("retryable");
    expect(classify("E_RATE_LIMIT_EXCEEDED")).toBe("retryable");
    // Resets by itself, but not within minutes: deferred by the hour, not retried with backoff.
    expect(classify("E_DAILY_LIMIT_EXCEEDED")).toBe("quota");
    // A server fault can follow acceptance: ambiguous.
    expect(classify("E_INTERNAL_SERVER_ERROR")).toBe("unknown");
    expect(classify("E_BRAND_NEW_CODE")).toBe("unknown");
    expect(mapCloudflareError(new TypeError("fetch failed")).classification).toBe("unknown");
    expect(mapCloudflareError("boom").classification).toBe("unknown");
  });

  it("treats a response without a messageId as unknown: the send may have been accepted", async () => {
    const { binding } = fakeBinding(() => ({}));
    await expect(new CloudflareEmailProvider(binding).send(message)).rejects.toMatchObject({
      classification: "unknown",
    });
  });

  it("does not report success when the binding returns no messageId", async () => {
    const { binding } = fakeBinding(() => ({}));
    await expect(new CloudflareEmailProvider(binding).send(message)).rejects.toMatchObject({
      code: "invalid_provider_response",
    });
  });
});
