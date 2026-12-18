import { describe, expect, it } from "vitest";
import {
  EXIT,
  buildConfig,
  maskAddress,
  redact,
  runSmoke,
  type SmokeConfig,
} from "../scripts/lib/smoke";

const KEY = "and_abcd1234_supersecretvalue99";
const config: SmokeConfig = {
  apiUrl: "https://api.example.test",
  apiKey: KEY,
  to: "owner@example.com",
  timeoutMs: 10_000,
  intervalMs: 1_000,
  allowProductionSend: true,
};

const healthOk = {
  name: "andersend",
  status: "ok",
  environment: "production",
  provider: "cloudflare",
  timestamp: "2026-01-01T00:00:00Z",
  database: "connected",
};
const emailRow = (status: string, extra: Record<string, unknown> = {}) => ({
  id: "email_1",
  projectId: "p",
  providerMessageId: null,
  idempotencyKey: null,
  from: "a@b.example",
  to: ["owner@example.com"],
  cc: [],
  bcc: [],
  replyTo: null,
  subject: "s",
  templateId: null,
  templateSlug: null,
  variables: null,
  html: null,
  text: "secret body",
  status,
  errorCode: null,
  errorMessage: null,
  queuedAt: null,
  sentAt: null,
  deliveredAt: null,
  failedAt: null,
  createdAt: "t",
  updatedAt: "t",
  ...extra,
});

type Handler = (url: string, init?: RequestInit) => Response | Promise<Response>;
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

function harness(handler: Handler) {
  const lines: string[] = [];
  const calls: { url: string; init?: RequestInit }[] = [];
  let clock = 0;
  const deps = {
    fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init });
      return handler(String(input), init);
    }) as typeof fetch,
    sleep: async (ms: number) => void (clock += ms),
    now: () => clock,
    log: (line: string) => void lines.push(line),
    randomId: () => "abc12345",
  };
  const posts = () => calls.filter((c) => c.init?.method === "POST");
  return { deps, lines, calls, posts };
}

function route(statuses: string[], events = ["queued", "processing", "sent"]): Handler {
  let polls = 0;
  return (url, init) => {
    if (url.endsWith("/health")) return json(healthOk);
    if (init?.method === "POST") return json({ id: "email_1", status: "queued" }, 202);
    if (url.endsWith("/events"))
      return json({
        data: events.map((type, i) => ({
          id: `e${i}`,
          emailId: "email_1",
          type,
          payload: { providerMessageId: "leak?" },
          createdAt: "t",
        })),
      });
    const status = statuses[Math.min(polls++, statuses.length - 1)]!;
    return json(emailRow(status, status === "sent" ? { providerMessageId: "cf_1" } : {}));
  };
}

describe("runSmoke", () => {
  it("reports provider acceptance after status progression and sends exactly once", async () => {
    const h = harness(route(["queued", "processing", "sent"]));
    expect(await runSmoke(config, h.deps)).toBe(EXIT.ok);
    expect(h.posts()).toHaveLength(1);
    const out = h.lines.join("\n");
    expect(out).toContain("PASS provider acceptance: status=sent providerMessageId=cf_1");
    expect(out).toContain("queued -> processing");
    expect(out).toContain("events: queued -> processing -> sent");
    expect(out).toContain("NOT proof of inbox delivery");
    const post = h.posts()[0]!;
    expect((post.init!.headers as Record<string, string>)["Idempotency-Key"]).toMatch(/^smoke-/);
  });

  it("never prints the key, auth header, body, full recipient or event payloads", async () => {
    const h = harness(route(["sent"]));
    await runSmoke(config, h.deps);
    const out = h.lines.join("\n");
    expect(out).not.toContain(KEY);
    expect(out).not.toMatch(/Bearer/);
    expect(out).not.toContain("secret body");
    expect(out).not.toContain("owner@example.com");
    expect(out).not.toContain("leak?");
    expect(out).toContain("o***@example.com");
  });

  it("maps invalid authentication to the auth exit code and stops", async () => {
    const h = harness((url) =>
      url.endsWith("/health") ? json(healthOk) : json({ error: { code: "unauthorized" } }, 401),
    );
    expect(await runSmoke(config, h.deps)).toBe(EXIT.auth);
    expect(h.posts()).toHaveLength(1);
  });

  it("reports an established provider failure with its code only", async () => {
    const h = harness((url, init) => {
      if (url.endsWith("/health")) return json(healthOk);
      if (init?.method === "POST") return json({ id: "email_1", status: "queued" }, 202);
      if (url.endsWith("/events")) return json({ data: [] });
      return json(
        emailRow("failed", { errorCode: "e_sender_not_verified", errorMessage: "SECRET" }),
      );
    });
    expect(await runSmoke(config, h.deps)).toBe(EXIT.providerFailed);
    const out = h.lines.join("\n");
    expect(out).toContain("e_sender_not_verified");
    expect(out).not.toContain("SECRET");
  });

  it("fails on unexpected submit and poll response formats", async () => {
    const badSubmit = harness((url) =>
      url.endsWith("/health") ? json(healthOk) : json({ nope: true }, 202),
    );
    expect(await runSmoke(config, badSubmit.deps)).toBe(EXIT.unexpected);

    const badHealth = harness(() => json({ hello: "world" }));
    expect(await runSmoke(config, badHealth.deps)).toBe(EXIT.unexpected);
    expect(badHealth.posts()).toHaveLength(0);

    const badPoll = harness((url, init) => {
      if (url.endsWith("/health")) return json(healthOk);
      if (init?.method === "POST") return json({ id: "email_1", status: "queued" }, 202);
      return json({ garbage: 1 });
    });
    expect(await runSmoke(config, badPoll.deps)).toBe(EXIT.unexpected);
  });

  it("treats a failing/unhealthy API as a health failure before sending", async () => {
    const h = harness(() =>
      json(
        {
          ...healthOk,
          status: "error",
          provider: "invalid",
          readiness: {
            configuration: "invalid",
            issues: ["email_provider_invalid"],
            bindings: { database: "connected", queue: "present", email: "missing" },
            senderPolicy: "restricted",
            deliveryVerification: "not_verified",
          },
        },
        503,
      ),
    );
    expect(await runSmoke(config, h.deps)).toBe(EXIT.health);
    expect(h.lines.join("\n")).toContain("email_provider_invalid");
    expect(h.posts()).toHaveLength(0);
  });

  it("refuses a non-local API that reports the mock provider", async () => {
    const h = harness(() => json({ ...healthOk, provider: "mock" }));
    expect(await runSmoke(config, h.deps)).toBe(EXIT.health);
    expect(h.posts()).toHaveLength(0);
  });

  it("handles network failure on health without sending", async () => {
    const h = harness(() => {
      throw new TypeError(`fetch failed for Bearer ${KEY}`);
    });
    expect(await runSmoke(config, h.deps)).toBe(EXIT.health);
    expect(h.lines.join("\n")).not.toContain(KEY);
  });

  it("does not re-send when the submit request fails ambiguously", async () => {
    const h = harness((url) => {
      if (url.endsWith("/health")) return json(healthOk);
      throw new TypeError("socket hang up");
    });
    expect(await runSmoke(config, h.deps)).toBe(EXIT.unexpected);
    expect(h.posts()).toHaveLength(1);
    expect(h.lines.join("\n")).toContain("--idempotency-key");
  });

  it("survives transient poll network errors without re-sending", async () => {
    let polls = 0;
    const h = harness((url, init) => {
      if (url.endsWith("/health")) return json(healthOk);
      if (init?.method === "POST") return json({ id: "email_1", status: "queued" }, 202);
      if (url.endsWith("/events")) return json({ data: [] });
      if (polls++ === 0) throw new TypeError("blip");
      return json(emailRow("sent", { providerMessageId: "cf_1" }));
    });
    expect(await runSmoke(config, h.deps)).toBe(EXIT.ok);
    expect(h.posts()).toHaveLength(1);
  });

  it("times out in bounded time without re-sending", async () => {
    const h = harness(route(["queued"]));
    expect(await runSmoke({ ...config, timeoutMs: 5_000 }, h.deps)).toBe(EXIT.timeout);
    expect(h.posts()).toHaveLength(1);
    expect(h.calls.filter((c) => /email_1$/.test(c.url)).length).toBeLessThanOrEqual(6);
    expect(h.lines.join("\n")).toContain("nothing was re-sent");
  });
});

describe("buildConfig", () => {
  const env = { ANDERSEND_API_KEY: KEY };

  it("requires the key in the environment and a recipient", () => {
    const result = buildConfig({}, {});
    expect(result.config).toBeUndefined();
    expect(result.errors.join(" ")).toMatch(/ANDERSEND_API_KEY/);
    expect(result.errors.join(" ")).toMatch(/--to/);
  });

  it("refuses production execution without the explicit opt-in flag", () => {
    const result = buildConfig(
      { "api-url": "https://api.mail.andersseen.dev", to: "a@b.example" },
      env,
    );
    expect(result.config).toBeUndefined();
    expect(result.errors.join(" ")).toMatch(/--allow-production-send/);
  });

  it("accepts production with opt-in and defaults to local without sending real mail", () => {
    expect(
      buildConfig(
        {
          "api-url": "https://api.mail.andersseen.dev",
          to: "a@b.example",
          "allow-production-send": true,
        },
        env,
      ).config,
    ).toMatchObject({ allowProductionSend: true });
    expect(buildConfig({ to: "a@b.example" }, env).config?.apiUrl).toBe("http://localhost:8787");
  });

  it("rejects plain-http remote URLs and bad timeouts", () => {
    const result = buildConfig(
      {
        "api-url": "http://example.com",
        to: "a@b.example",
        timeout: "0",
        "allow-production-send": true,
      },
      env,
    );
    expect(result.errors.join(" ")).toMatch(/https/);
    expect(result.errors.join(" ")).toMatch(/timeout/);
  });
});

describe("redaction helpers", () => {
  it("redacts keys, bearer tokens and masks addresses", () => {
    expect(redact(`x Bearer abc.def y ${KEY} z`, [KEY])).not.toMatch(/abc\.def|supersecret/);
    expect(maskAddress("ana@example.com")).toBe("a***@example.com");
    expect(maskAddress("garbage")).toBe("***");
  });
});
