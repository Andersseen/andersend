import { describe, expect, it, vi } from "vitest";
import { createAndersendClient } from "./client";
import {
  AndersendApiError,
  AndersendAuthError,
  AndersendConfigError,
  AndersendInvalidInputError,
  AndersendProviderError,
  AndersendRateLimitError,
} from "./errors";
import { parseRetryAfter, sanitizeServerMessage } from "./transport";

const KEY = "and_test_fictionalkey1234";
const message = { to: "user@example.com", subject: "Hi", text: "Hello" };

function reply(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(body === undefined ? null : JSON.stringify(body), { status, headers });
}

function clientWith(fetchMock: typeof fetch, extra: Record<string, unknown> = {}) {
  return createAndersendClient({ apiKey: KEY, fetch: fetchMock, ...extra });
}

describe("client configuration", () => {
  it.each([
    ["missing key", { apiKey: undefined }],
    ["empty key", { apiKey: "" }],
    ["key with whitespace", { apiKey: "and test" }],
    ["key with newline", { apiKey: "and\nkey" }],
    ["relative baseUrl", { baseUrl: "/v1" }],
    ["non-http baseUrl", { baseUrl: "ftp://api.example.com" }],
    ["cleartext remote baseUrl", { baseUrl: "http://api.example.com" }],
    ["baseUrl with credentials", { baseUrl: "https://user:pw@api.example.com" }],
    ["zero timeout", { timeoutMs: 0 }],
    ["NaN timeout", { timeoutMs: Number.NaN }],
    ["huge timeout", { timeoutMs: 10 * 60_000 + 1 }],
    ["non-function fetch", { fetch: "nope" }],
  ])("rejects %s with a typed error that never echoes values", (_name, override) => {
    const options = { apiKey: KEY, ...override } as never;
    let thrown: unknown;
    try {
      createAndersendClient(options);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(AndersendConfigError);
    expect(thrown).toBeInstanceOf(AndersendAuthError);
    expect(thrown).toBeInstanceOf(AndersendApiError);
    expect(String((thrown as Error).message)).not.toContain(KEY);
    expect((thrown as AndersendConfigError).code).toBe("invalid_config");
    expect((thrown as AndersendConfigError).retryable).toBe(false);
  });

  it("allows cleartext http only for localhost", () => {
    expect(() => clientWith(vi.fn(), { baseUrl: "http://localhost:8787" })).not.toThrow();
    expect(() => clientWith(vi.fn(), { baseUrl: "http://127.0.0.1:8787" })).not.toThrow();
  });

  it("normalizes trailing slashes in baseUrl for send() and resources", async () => {
    const f = vi
      .fn()
      .mockImplementation(async (url: string) =>
        url.endsWith("/health") ? reply({}) : reply({ id: "email_1", status: "queued" }, 202),
      );
    const client = clientWith(f as never, { baseUrl: "https://api.example.com//" });
    await client.send(message);
    expect(f.mock.calls[0]?.[0]).toBe("https://api.example.com/v1/emails");
  });

  it("calls the global fetch without detaching it (Workers: no Illegal invocation)", async () => {
    const original = globalThis.fetch;
    const spy = vi.fn(async function (this: unknown) {
      expect(this === undefined || this === globalThis).toBe(true);
      return reply({ id: "email_1", status: "queued" }, 202);
    });
    globalThis.fetch = spy as never;
    try {
      await createAndersendClient({ apiKey: KEY }).send(message);
      expect(spy).toHaveBeenCalledOnce();
    } finally {
      globalThis.fetch = original;
    }
  });
});

describe("send(): failure semantics", () => {
  it("does not turn a missing Retry-After into zero", async () => {
    const client = clientWith(vi.fn().mockResolvedValue(reply({}, 429)));
    const error = await client.send(message).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AndersendRateLimitError);
    expect((error as AndersendRateLimitError).retryAfterSeconds).toBeUndefined();
  });

  it("parses Retry-After seconds, HTTP dates and rejects garbage", () => {
    expect(parseRetryAfter(null)).toBeUndefined();
    expect(parseRetryAfter("")).toBeUndefined();
    expect(parseRetryAfter("abc")).toBeUndefined();
    expect(parseRetryAfter("-5")).toBeUndefined();
    expect(parseRetryAfter("0")).toBe(0);
    expect(parseRetryAfter("30")).toBe(30);
    const now = Date.parse("2026-01-01T00:00:00Z");
    expect(parseRetryAfter("Thu, 01 Jan 2026 00:01:00 GMT", now)).toBe(60);
    expect(parseRetryAfter("Wed, 31 Dec 2025 23:00:00 GMT", now)).toBe(0);
  });

  it("maps 409 to a non-retryable conflict that points at idempotencyKey", async () => {
    const client = clientWith(
      vi.fn().mockResolvedValue(reply({ error: { code: "conflict", requestId: "r1" } }, 409)),
    );
    const error = await client.send({ ...message, idempotencyKey: "k1" }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AndersendInvalidInputError);
    expect(error).toMatchObject({
      status: 409,
      code: "conflict",
      retryable: false,
      requestId: "r1",
    });
    expect((error as AndersendInvalidInputError).fields).toEqual(["idempotencyKey"]);
  });

  it("maps 403 to an auth error naming the scope, without echoing server text", async () => {
    const client = clientWith(
      vi.fn().mockResolvedValue(reply({ error: { message: `leak ${KEY} user@example.com` } }, 403)),
    );
    const error = (await client.send(message).catch((e: unknown) => e)) as AndersendAuthError;
    expect(error).toBeInstanceOf(AndersendAuthError);
    expect(error.message).toContain("emails:send");
    expect(error.message).not.toContain(KEY);
    expect(error.message).not.toContain("user@example.com");
  });

  it("reports a network failure as retryable without leaking the cause", async () => {
    const client = clientWith(
      vi.fn().mockRejectedValue(new TypeError(`fetch failed for https://x/?key=${KEY}`)),
    );
    const error = (await client.send(message).catch((e: unknown) => e)) as AndersendProviderError;
    expect(error).toBeInstanceOf(AndersendProviderError);
    expect(error).toMatchObject({ code: "network_error", retryable: true, status: 0 });
    expect(error.message).not.toContain(KEY);
    expect(error.cause).toBeUndefined();
  });

  it("times out a hung request, even if fetch ignores the abort signal", async () => {
    vi.useFakeTimers();
    try {
      const client = clientWith(vi.fn().mockReturnValue(new Promise(() => {})), { timeoutMs: 50 });
      const pending = client.send(message).catch((e: unknown) => e);
      await vi.advanceTimersByTimeAsync(60);
      const error = (await pending) as AndersendProviderError;
      expect(error).toMatchObject({ code: "timeout", retryable: true, status: 0 });
      // Never claims the server rejected the message.
      expect(error.message).toMatch(/may still have processed/);
      expect(error.message).toMatch(/same idempotencyKey/);
    } finally {
      vi.useRealTimers();
    }
  });

  it("aborts on the caller's signal and does not mark it retryable", async () => {
    const controller = new AbortController();
    const client = clientWith(vi.fn().mockImplementation(() => new Promise(() => {})) as never);
    const pending = client.send(message, { signal: controller.signal }).catch((e: unknown) => e);
    controller.abort();
    expect(await pending).toMatchObject({ code: "aborted", retryable: false });
    const already = await client
      .send(message, { signal: controller.signal })
      .catch((e: unknown) => e);
    expect(already).toMatchObject({ code: "aborted" });
  });

  it.each([
    ["empty 2xx body", () => new Response(null, { status: 202 })],
    ["non-JSON 2xx body", () => new Response("<html>", { status: 200 })],
    ["wrong-shape 2xx body", () => reply({ nope: true }, 202)],
  ])("treats a %s as a non-retryable bad_response", async (_n, make) => {
    const error = await clientWith(vi.fn().mockResolvedValue(make()))
      .send(message)
      .catch((e: unknown) => e);
    expect(error).toMatchObject({ code: "bad_response", retryable: false });
  });

  it("forwards every message policy and never retries", async () => {
    const f = vi.fn().mockResolvedValue(reply({ id: "email_1", status: "queued" }, 202));
    const client = clientWith(f as never);
    await client.send({
      ...message,
      from: "Auth <auth@example.com>",
      replyTo: "help@example.com",
      sensitive: true,
      expiresInSeconds: 600,
      idempotencyKey: "verify-user-1",
    });
    const [, init] = f.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(init.body as string)).toMatchObject({
      from: "Auth <auth@example.com>",
      replyTo: "help@example.com",
      sensitive: true,
      expiresInSeconds: 600,
    });
    expect(new Headers(init.headers).get("Idempotency-Key")).toBe("verify-user-1");

    const failing = vi.fn().mockResolvedValue(reply({}, 503));
    await clientWith(failing as never)
      .send(message)
      .catch(() => {});
    expect(failing).toHaveBeenCalledTimes(1);
  });
});

describe("resource client hardening", () => {
  it("redacts the API key and control characters from server messages", async () => {
    const client = clientWith(
      vi
        .fn()
        .mockResolvedValue(
          reply(
            { error: { code: "forbidden", message: `bad ${KEY}\r\nInjected: x`, requestId: "r" } },
            403,
          ),
        ),
    );
    const error = (await client.templates.list().catch((e: unknown) => e)) as AndersendApiError;
    expect(error).toBeInstanceOf(AndersendApiError);
    expect(error.message).not.toContain(KEY);
    expect(error.message).not.toMatch(/[\r\n]/);
    expect(error.message.length).toBeLessThanOrEqual(200);
  });

  it("bounds oversized server messages and ignores non-string ones", () => {
    expect(sanitizeServerMessage("x".repeat(500), KEY)).toHaveLength(200);
    expect(sanitizeServerMessage({ a: 1 }, KEY)).toBeUndefined();
    expect(sanitizeServerMessage("   ", KEY)).toBeUndefined();
  });

  it("wraps network failures and timeouts instead of leaking raw fetch errors", async () => {
    const client = clientWith(vi.fn().mockRejectedValue(new TypeError("boom")));
    expect(await client.stats.get().catch((e: unknown) => e)).toBeInstanceOf(
      AndersendProviderError,
    );
  });

  it("turns a malformed success body into bad_response, not a ZodError", async () => {
    const client = clientWith(vi.fn().mockResolvedValue(reply({ id: 7 })));
    const error = await client.emails.getStatus("email_1").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AndersendProviderError);
    expect(error).toMatchObject({ code: "bad_response" });
  });

  it("accepts 204 for void endpoints and rejects it for body endpoints", async () => {
    const client = clientWith(vi.fn().mockResolvedValue(new Response(null, { status: 204 })));
    await expect(client.templates.delete("welcome")).resolves.toBeUndefined();
    await expect(client.stats.get()).rejects.toMatchObject({ code: "bad_response" });
  });

  it("fetches delivery status with a restricted (sender) key's route", async () => {
    const f = vi.fn().mockResolvedValue(
      reply({
        id: "email_1",
        status: "delivery_unknown",
        sensitive: true,
        expiresAt: null,
        errorCode: null,
        queuedAt: "2026-01-01T00:00:00.000Z",
        sentAt: null,
        deliveredAt: null,
        failedAt: null,
        updatedAt: "2026-01-01T00:00:00.000Z",
      }),
    );
    const status = await clientWith(f as never).emails.getStatus("email_1");
    expect(f.mock.calls[0]?.[0]).toBe("https://api.mail.andersseen.dev/v1/emails/email_1/status");
    expect(status.status).toBe("delivery_unknown");
  });
});
