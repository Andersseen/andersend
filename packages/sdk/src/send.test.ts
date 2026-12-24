import { describe, expect, it, vi } from "vitest";
import { createAndersendClient, type EmailSender } from "./index";
import {
  AndersendApiError,
  AndersendAuthError,
  AndersendInvalidInputError,
  AndersendProviderError,
  AndersendRateLimitError,
} from "./index";

const SECRET_KEY = "and_abcd1234_supersecret";
const message = {
  to: "user@example.com",
  subject: "Your code",
  text: "Code: 482913",
};

function reply(body: unknown, status: number, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}
const errBody = (code: string) => ({
  error: { code, message: "server text with 482913", requestId: "req_9" },
});

function setup(
  fetchMock = vi.fn().mockResolvedValue(reply({ id: "email_1", status: "queued" }, 202)),
) {
  const client = createAndersendClient({
    apiKey: SECRET_KEY,
    baseUrl: "https://api.test",
    fetch: fetchMock,
  });
  return { client, fetchMock };
}

describe("client.send", () => {
  it("satisfies the structural EmailSender type and returns id, status and replayed", async () => {
    const { client, fetchMock } = setup();
    const sender: EmailSender = client;
    await expect(sender.send(message)).resolves.toEqual({
      id: "email_1",
      status: "queued",
      replayed: false,
    });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.test/v1/emails");
    expect(new Headers(init.headers).get("Authorization")).toBe(`Bearer ${SECRET_KEY}`);
    expect(JSON.parse(init.body as string)).toEqual({
      to: ["user@example.com"],
      subject: "Your code",
      text: "Code: 482913",
    });
  });

  it("reports a retry that found an already failed message", async () => {
    const { client } = setup(
      vi
        .fn()
        .mockResolvedValue(
          reply({ id: "email_1", status: "failed" }, 202, { "Idempotent-Replayed": "true" }),
        ),
    );
    await expect(client.send({ ...message, idempotencyKey: "k-1" })).resolves.toEqual({
      id: "email_1",
      status: "failed",
      replayed: true,
    });
  });

  it("supports text-only mail and passes optional fields, defaultFrom and idempotency key", async () => {
    const fetchMock = vi.fn().mockResolvedValue(reply({ id: "e2", status: "queued" }, 202));
    const client = createAndersendClient({
      apiKey: SECRET_KEY,
      fetch: fetchMock,
      defaultFrom: "Forge <login@forge.dev>",
    });
    await client.send({
      ...message,
      html: "<p>x</p>",
      replyTo: "help@forge.dev",
      idempotencyKey: "k1",
    });
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(init.body as string)).toMatchObject({
      html: "<p>x</p>",
      from: "Forge <login@forge.dev>",
      replyTo: "help@forge.dev",
    });
    expect(new Headers(init.headers).get("Idempotency-Key")).toBe("k1");
  });

  it.each([
    ["with spaces", "has space"],
    ["empty", ""],
    ["too long", "k".repeat(256)],
    ["non-ascii", "clé"],
  ])("rejects an idempotency key the API would reject (%s) before any request", async (_n, key) => {
    const fetchMock = vi.fn();
    const client = createAndersendClient({ apiKey: SECRET_KEY, fetch: fetchMock });
    await expect(client.send({ ...message, idempotencyKey: key })).rejects.toMatchObject({
      fields: ["idempotencyKey"],
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("surfaces an idempotency conflict (409) as an invalid-input error without echoing content", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        reply({ error: { code: "conflict", message: "m", requestId: "r1" } }, 409),
      );
    const client = createAndersendClient({ apiKey: SECRET_KEY, fetch: fetchMock });
    const error = await client.send({ ...message, idempotencyKey: "k-1" }).catch((e) => e);
    expect(error).toBeInstanceOf(AndersendInvalidInputError);
    expect(error.status).toBe(409);
    expect(JSON.stringify(error)).not.toContain("482913");
  });

  it.each([
    ["to", { to: "a@b.co, c@d.co" }],
    ["to", { to: "not-an-email" }],
    ["subject", { subject: "Hi\r\nBcc: evil@x.co" }],
    ["subject", { subject: "  " }],
    ["text", { text: "" }],
    ["from", { from: "a@b.co\nBcc: x@y.co" }],
    ["replyTo", { replyTo: "nope" }],
    // Rules the API enforces: accepting these locally would only move the failure to the server.
    ["to", { to: "Ana <a@b.co>" }],
    ["from", { from: "Pérez, Ana <a@b.co>" }],
    ["replyTo", { replyTo: '"Ana" <a@b.co>' }],
  ])("rejects invalid %s locally without calling the network", async (field, patch) => {
    const { client, fetchMock } = setup();
    const error = await client.send({ ...message, ...patch }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AndersendInvalidInputError);
    expect(error).toBeInstanceOf(AndersendApiError);
    expect((error as AndersendInvalidInputError).fields).toContain(field);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("maps 401/403/404 to AndersendAuthError (not retryable)", async () => {
    for (const status of [401, 403, 404]) {
      const { client } = setup(vi.fn().mockResolvedValue(reply(errBody("unauthorized"), status)));
      const error = await client.send(message).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(AndersendAuthError);
      expect(error).toMatchObject({
        kind: "auth_config",
        status,
        retryable: false,
        requestId: "req_9",
      });
    }
  });

  it("maps 422 to AndersendInvalidInputError", async () => {
    const { client } = setup(vi.fn().mockResolvedValue(reply(errBody("validation_error"), 422)));
    await expect(client.send(message)).rejects.toMatchObject({
      kind: "invalid_input",
      status: 422,
      retryable: false,
    });
  });

  it("maps 429 to AndersendRateLimitError with Retry-After", async () => {
    const { client } = setup(vi.fn().mockResolvedValue(reply({}, 429, { "Retry-After": "30" })));
    const error = await client.send(message).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AndersendRateLimitError);
    expect(error).toMatchObject({
      kind: "rate_limit",
      retryable: true,
      retryAfterSeconds: 30,
    });
  });

  it("maps the API's real rate-limit envelope (code rate_limited) without retrying on its own", async () => {
    // Exactly what apps/api answers when a key's allowance is exhausted.
    const envelope = {
      error: {
        code: "rate_limited",
        message: "The sending allowance for this API key or project is exhausted",
        requestId: "req_123",
        details: { limit: "accepted_emails" },
      },
    };
    const fetchMock = vi.fn().mockResolvedValue(reply(envelope, 429, { "Retry-After": "1800" }));
    const { client } = setup(fetchMock);
    const error = await client
      .send({ ...message, idempotencyKey: "form:42" })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AndersendRateLimitError);
    expect(error).toMatchObject({
      kind: "rate_limit",
      status: 429,
      retryable: true,
      retryAfterSeconds: 1800,
      requestId: "req_123",
    });
    // Retrying is the caller's decision: one call, exactly one HTTP request.
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String((error as Error).message)).not.toContain("accepted_emails");
  });

  it("maps 5xx and network failures to a retryable AndersendProviderError", async () => {
    const five = setup(vi.fn().mockResolvedValue(reply(errBody("internal_error"), 503)));
    await expect(five.client.send(message)).rejects.toBeInstanceOf(AndersendProviderError);
    await expect(five.client.send(message)).rejects.toMatchObject({
      kind: "provider",
      retryable: true,
    });

    const net = setup(
      vi.fn().mockRejectedValue(new TypeError("fetch failed https://api.test user@example.com")),
    );
    await expect(net.client.send(message)).rejects.toMatchObject({
      kind: "provider",
      status: 0,
      retryable: true,
    });
  });

  it("treats an unreadable success body as a non-retryable provider error", async () => {
    const { client } = setup(vi.fn().mockResolvedValue(reply({ nope: true }, 202)));
    await expect(client.send(message)).rejects.toMatchObject({
      kind: "provider",
      retryable: false,
    });
  });

  it("never leaks the API key, recipient, subject or code into error messages, or logs anything", async () => {
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((m) =>
      vi.spyOn(console, m),
    );
    const cases = [
      vi.fn().mockResolvedValue(reply(errBody("unauthorized"), 401)),
      vi.fn().mockResolvedValue(reply(errBody("internal_error"), 500)),
      vi.fn().mockResolvedValue(reply({}, 429)),
      vi.fn().mockResolvedValue(reply(errBody("validation_error"), 422)),
      vi.fn().mockRejectedValue(new Error(`boom ${SECRET_KEY} user@example.com 482913`)),
    ];
    for (const fetchMock of cases) {
      const error = (await setup(fetchMock)
        .client.send(message)
        .catch((e: unknown) => e)) as Error;
      const text = `${error.message} ${error.stack?.split("\n")[0]} ${JSON.stringify(error)}`;
      for (const secret of [SECRET_KEY, "user@example.com", "482913", "Your code"])
        expect(text).not.toContain(secret);
    }
    const bad = (await setup()
      .client.send({ ...message, to: "x" })
      .catch((e: unknown) => e)) as Error;
    expect(JSON.stringify(bad) + bad.message).not.toContain("482913");
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });
});

describe("Workers compatibility", () => {
  // Vite-only API (statically replaced, so it must be spelled out); ts-ignore keeps the SDK free
  // of Vite/Node typings.
  // @ts-expect-error `glob` is not in the SDK's ImportMeta typings
  const raw: Record<string, string> = import.meta.glob(["./*.ts", "!./*.test.ts"], {
    query: "?raw",
    import: "default",
    eager: true,
  });
  const sources = Object.entries(raw).map(
    ([file, source]) =>
      [file, source.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "")] as [string, string],
  );

  it("runtime sources import no Node built-ins and use no Node-only globals", () => {
    for (const [file, source] of sources) {
      expect(source, file).not.toMatch(
        /from\s+["'](node:|fs|path|net|tls|http|https|crypto|os|stream|child_process|buffer)["']/,
      );
      expect(source, file).not.toMatch(
        /\brequire\(|\bprocess\.|\bBuffer\b|__dirname|XMLHttpRequest/,
      );
    }
  });

  it("depends only on zod and the contracts package", () => {
    const imports = new Set(
      sources.flatMap(([, source]) =>
        [...source.matchAll(/from\s+["']([^."'][^"']*)["']/g)].map((m) => m[1]),
      ),
    );
    expect([...imports].sort()).toEqual(["@andersseen/contracts", "zod"]);
  });

  it("works with only the global fetch (no injected fetch)", async () => {
    const fetchSpy = vi.fn().mockResolvedValue(reply({ id: "w1", status: "queued" }, 202));
    vi.stubGlobal("fetch", fetchSpy);
    try {
      const client = createAndersendClient({ apiKey: SECRET_KEY });
      await expect(client.send(message)).resolves.toEqual({
        id: "w1",
        status: "queued",
        replayed: false,
      });
      expect(fetchSpy).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("client.send sensitive-message policy", () => {
  it("sends `sensitive` and `expiresInSeconds` only when asked, keeping the default body unchanged", async () => {
    const plain = setup();
    await plain.client.send(message);
    expect(
      JSON.parse((plain.fetchMock.mock.calls[0] as [string, RequestInit])[1].body as string),
    ).not.toHaveProperty("sensitive");

    const flagged = setup();
    await flagged.client.send({ ...message, sensitive: true, expiresInSeconds: 600 });
    expect(
      JSON.parse((flagged.fetchMock.mock.calls[0] as [string, RequestInit])[1].body as string),
    ).toMatchObject({
      sensitive: true,
      expiresInSeconds: 600,
    });
  });

  it("validates the policy locally with the same bounds as the API, naming fields only", async () => {
    const { client, fetchMock } = setup();
    for (const bad of [
      { expiresInSeconds: 5 },
      { expiresInSeconds: 1.5 },
      { expiresInSeconds: 99_999_999 },
      { sensitive: true, expiresInSeconds: 86_401 },
      { sensitive: "yes" },
    ]) {
      const error = await client.send({ ...message, ...(bad as object) }).catch((e) => e);
      expect(error).toBeInstanceOf(AndersendInvalidInputError);
      expect(error.message).not.toContain("482913");
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("still satisfies the structural EmailSender type", () => {
    const { client } = setup();
    const sender: EmailSender = client;
    expect(typeof sender.send).toBe("function");
  });
});
