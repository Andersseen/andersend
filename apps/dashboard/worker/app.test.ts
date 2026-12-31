import { beforeAll, describe, expect, it, vi } from "vitest";
import { createDashboardWorker, type DashboardDeps } from "./app";
import type { DashboardEnv } from "./config";
import { AUDIENCE, ORIGIN, OWNER, TEAM, createTestAccess } from "./test-identity";

const API = "https://api.example.com";
const KEY = "and_testkey1_SECRETSECRETSECRET";

let access: Awaited<ReturnType<typeof createTestAccess>>;
beforeAll(async () => {
  access = await createTestAccess();
});

const env = (overrides: Partial<DashboardEnv> = {}): DashboardEnv => ({
  ACCESS_TEAM_DOMAIN: TEAM,
  ACCESS_AUD: AUDIENCE,
  ACCESS_OWNER_EMAILS: `${OWNER}, second@example.com`,
  DASHBOARD_ORIGIN: ORIGIN,
  ANDERSEND_API_URL: API,
  ANDERSEND_API_KEY: KEY,
  ASSETS: {
    fetch: async () =>
      new Response("<html>app</html>", { headers: { "Content-Type": "text/html" } }),
  },
  ...overrides,
});

const localEnv = (overrides: Partial<DashboardEnv> = {}) =>
  env({
    DASHBOARD_AUTH_MODE: "local",
    ANDERSEND_API_URL: "http://localhost:8787",
    ANDERSEND_API_KEY: "and_dev_local",
    ...overrides,
  });

const stats = {
  totalEmails: 0,
  sentToday: 0,
  delivered: 0,
  failed: 0,
  deliveryRate: 0,
  activeTemplates: 0,
  recentActivity: [],
  recentEmails: [],
};

function setup(
  respond: (url: string, init: RequestInit) => Response | Promise<Response> = () =>
    Response.json(stats),
  deps: DashboardDeps = {},
) {
  const upstream = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) =>
    respond(String(url), init ?? {}),
  );
  const logs: Record<string, unknown>[] = [];
  const worker = createDashboardWorker({
    fetch: upstream as typeof fetch,
    keys: access.keys,
    log: (entry) => logs.push(entry),
    ...deps,
  });
  return { worker, upstream, logs };
}

async function request(
  path: string,
  init: RequestInit & { token?: string | null; origin?: string } = {},
) {
  const { token, origin, ...rest } = init;
  const headers = new Headers(rest.headers);
  const jwt = token === undefined ? await access.token() : token;
  if (jwt) headers.set("Cf-Access-Jwt-Assertion", jwt);
  return new Request(`${origin ?? ORIGIN}${path}`, { ...rest, headers });
}

const write = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  request(path, {
    method: "POST",
    body: typeof body === "string" ? body : JSON.stringify(body),
    headers: {
      "Content-Type": "application/json",
      Origin: ORIGIN,
      "X-Andersend-Dashboard": "1",
      ...headers,
    },
  });

const email = { to: ["a@example.com"], subject: "Hi", text: "Hello" };
const code = async (response: Response) =>
  ((await response.json()) as { error: { code: string } }).error.code;

describe("authentication", () => {
  it("admits a configured owner and reports the verified identity", async () => {
    const { worker } = setup();
    const response = await worker.fetch(await request("/bff/session"), env());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      mode: "access",
      email: OWNER,
      apiConfigured: true,
      projects: [],
      missingConfig: [],
    });
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  });

  const rejected: [string, () => Promise<string | null>, number][] = [
    ["missing", async () => null, 401],
    ["malformed", async () => "not-a-jwt", 401],
    ["wrongly signed", () => access.token({ forged: true }), 401],
    ["from another issuer", () => access.token({ issuer: "https://x.cloudflareaccess.com" }), 401],
    ["for another application", () => access.token({ audience: "other" }), 401],
    ["expired", () => access.token({ expiresAt: Math.floor(Date.now() / 1000) - 30 }), 401],
    ["not yet valid", () => access.token({ notBefore: Math.floor(Date.now() / 1000) + 300 }), 401],
    ["a different person", () => access.token({ claims: { email: "evil@example.com" } }), 403],
    ["a team-wide session token", () => access.token({ claims: { type: "org" } }), 403],
    ["a service token", () => access.token({ claims: { email: undefined } }), 403],
  ];

  it.each(rejected)("refuses a token that is %s", async (_name, mint, status) => {
    const { worker, upstream } = setup();
    for (const path of ["/bff/v1/stats", "/", "/assets/main.js"]) {
      const response = await worker.fetch(await request(path, { token: await mint() }), env());
      expect(response.status).toBe(status);
      expect(await response.text()).not.toContain("<html>app</html>");
    }
    expect(upstream).not.toHaveBeenCalled();
  });

  it("ignores unsigned identity headers", async () => {
    const { worker, upstream } = setup();
    const response = await worker.fetch(
      await request("/bff/v1/stats", {
        token: null,
        headers: { "Cf-Access-Authenticated-User-Email": OWNER, Cookie: "CF_Authorization=x" },
      }),
      env(),
    );
    expect(response.status).toBe(401);
    expect(upstream).not.toHaveBeenCalled();
  });

  it("answers 503, not 401, when the signing keys cannot be fetched", async () => {
    const { worker } = setup(undefined, {
      keys: () => async () => {
        throw new TypeError("network");
      },
    });
    const response = await worker.fetch(await request("/bff/session"), env());
    expect(response.status).toBe(503);
  });

  it.each([
    "https://andersend-dashboard.someone.workers.dev",
    "https://abc123-andersend-dashboard.someone.workers.dev",
    "http://dashboard.example.com",
  ])("refuses a valid token on another origin: %s", async (origin) => {
    const { worker } = setup();
    const response = await worker.fetch(await request("/bff/session", { origin }), env());
    expect(response.status).toBe(403);
    expect(await code(response)).toBe("unapproved_host");
  });

  it.each(["ACCESS_TEAM_DOMAIN", "ACCESS_AUD", "ACCESS_OWNER_EMAILS", "DASHBOARD_ORIGIN"] as const)(
    "is closed when %s is missing",
    async (name) => {
      const { worker, upstream } = setup();
      for (const path of ["/bff/session", "/"]) {
        const response = await worker.fetch(await request(path), env({ [name]: undefined }));
        expect(response.status).toBe(503);
        expect(await response.text()).toContain(name);
      }
      expect(upstream).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["ACCESS_TEAM_DOMAIN", "https://evil.example.com"],
    ["ACCESS_OWNER_EMAILS", "*@example.com"],
    ["DASHBOARD_ORIGIN", "http://dashboard.example.com"],
  ] as const)("treats a malformed %s as missing", async (name, value) => {
    const { worker } = setup();
    const response = await worker.fetch(await request("/bff/session"), env({ [name]: value }));
    expect(response.status).toBe(503);
  });
});

describe("local development mode", () => {
  const local = "http://localhost:5173";

  it("works on loopback without an identity", async () => {
    const { worker } = setup();
    const response = await worker.fetch(
      await request("/bff/session", { origin: local, token: null }),
      localEnv(),
    );
    expect(await response.json()).toMatchObject({ mode: "local", email: null });
  });

  it("is refused on a public host", async () => {
    const { worker, upstream } = setup();
    const response = await worker.fetch(await request("/bff/v1/stats"), localEnv());
    expect(response.status).toBe(403);
    expect(upstream).not.toHaveBeenCalled();
  });

  it("is refused against a non-local API", async () => {
    const { worker } = setup();
    const response = await worker.fetch(
      await request("/bff/session", { origin: local }),
      localEnv({ ANDERSEND_API_URL: API }),
    );
    expect(response.status).toBe(503);
  });

  it("is not the default", async () => {
    const { worker } = setup();
    const response = await worker.fetch(
      new Request(`${local}/bff/session`),
      localEnv({ DASHBOARD_AUTH_MODE: undefined, DASHBOARD_ORIGIN: undefined }),
    );
    expect(response.status).toBe(503);
  });
});

describe("allow-list", () => {
  it("builds the upstream request itself, forwarding no incoming identity", async () => {
    const { worker, upstream } = setup();
    const response = await worker.fetch(
      await request("/bff/v1/stats", {
        headers: { Authorization: "Bearer attacker", Cookie: "CF_Authorization=abc" },
      }),
      env(),
    );
    expect(response.status).toBe(200);
    const [url, init] = upstream.mock.calls[0]!;
    expect(url).toBe(`${API}/v1/stats`);
    expect(Object.fromEntries(new Headers(init!.headers))).toEqual({
      accept: "application/json",
      authorization: `Bearer ${KEY}`,
    });
    expect(init!.redirect).toBe("manual");
  });

  it.each([
    "/bff/v1/dev/reset",
    "/bff/v1/emails/abc/status",
    "/bff/v1/emails/..%2F..%2Fdev",
    "/bff/v1/unknown",
    "/bff/https://evil.example.com",
    "/bff//evil.example.com/v1/stats",
  ])("rejects the unknown path %s", async (path) => {
    const { worker, upstream } = setup();
    const response = await worker.fetch(await request(path), env());
    expect(response.status).toBe(404);
    expect(upstream).not.toHaveBeenCalled();
  });

  it.each([
    ["DELETE", "/bff/v1/templates/tpl_1"],
    ["POST", "/bff/v1/templates/tpl_1"],
    ["POST", "/bff/v1/api-keys"],
    ["OPTIONS", "/bff/v1/stats"],
  ])("rejects %s %s", async (method, path) => {
    const { worker, upstream } = setup();
    const response = await worker.fetch(await request(path, { method }), env());
    expect(response.status).toBe(405);
    expect(upstream).not.toHaveBeenCalled();
  });

  it.each([
    "/bff/v1/stats?projectId=other",
    "/bff/v1/emails?projectId=other",
    "/bff/v1/emails?page=1&page=2",
    "/bff/v1/emails?pageSize=10000",
  ])("rejects the query in %s", async (path) => {
    const { worker, upstream } = setup();
    const response = await worker.fetch(await request(path), env());
    expect(response.status).toBe(400);
    expect(upstream).not.toHaveBeenCalled();
  });

  it("drops response fields the contract does not name", async () => {
    const { worker } = setup(() => Response.json({ ...stats, html: "<p>secret body</p>" }));
    const response = await worker.fetch(await request("/bff/v1/stats"), env());
    expect(await response.text()).not.toContain("secret body");
  });
});

describe("several projects", () => {
  const PORTFOLIO = "and_portfol1_SECRETPORTFOLIOSECRET";
  const FORGE = "and_forgecm1_SECRETFORGESECRETFORG";
  const several = (value = `portfolio=${PORTFOLIO}, forge-cms=${FORGE}`) =>
    env({ ANDERSEND_API_KEY: undefined, ANDERSEND_API_KEYS: value });

  it("tells the browser the names and never the keys", async () => {
    const { worker } = setup();
    const text = await (await worker.fetch(await request("/bff/session"), several())).text();
    expect(JSON.parse(text)).toMatchObject({
      apiConfigured: true,
      projects: ["portfolio", "forge-cms"],
    });
    expect(text).not.toContain("SECRET");
  });

  it.each([
    ["portfolio", PORTFOLIO],
    ["forge-cms", FORGE],
  ])("uses the key of the project in the address: %s", async (name, key) => {
    const { worker, upstream } = setup();
    const response = await worker.fetch(await request(`/bff/p/${name}/v1/stats`), several());
    expect(response.status).toBe(200);
    const [url, init] = upstream.mock.calls[0]!;
    expect(url).toBe(`${API}/v1/stats`);
    expect(new Headers(init!.headers).get("Authorization")).toBe(`Bearer ${key}`);
  });

  it("applies the write rules and the allow-list to a named project", async () => {
    const { worker, upstream } = setup();
    const forged = await write("/bff/p/portfolio/v1/emails", email, {
      Origin: "https://evil.test",
    });
    expect((await worker.fetch(forged, several())).status).toBe(403);
    for (const path of ["/v1/dev/reset", "/session", "/health", "", "/p/forge-cms/v1/stats"]) {
      const response = await worker.fetch(await request(`/bff/p/portfolio${path}`), several());
      expect(response.status, path).toBe(404);
    }
    expect(upstream).not.toHaveBeenCalled();
  });

  it.each([
    ["an unknown project", "/bff/p/other/v1/stats", several],
    ["no project", "/bff/v1/stats", several],
    ["a project when the only key has no name", "/bff/p/portfolio/v1/stats", env],
  ])("answers 404 without using another key: %s", async (_name, path, environment) => {
    const { worker, upstream } = setup();
    const response = await worker.fetch(await request(path), environment());
    expect(response.status).toBe(404);
    expect(await code(response)).toBe("unknown_project");
    expect(upstream).not.toHaveBeenCalled();
  });

  it("checks the API's health without a project or a key", async () => {
    const { worker, upstream } = setup(() => Response.json({}));
    await worker.fetch(await request("/bff/health"), several());
    expect(new Headers(upstream.mock.calls[0]![1]!.headers).has("Authorization")).toBe(false);
  });

  it.each([
    ["no name", PORTFOLIO],
    ["a repeated name", `a=${PORTFOLIO},a=${FORGE}`],
    ["a repeated key", `a=${PORTFOLIO},b=${PORTFOLIO}`],
    ["a name that is not an address", `My App=${PORTFOLIO}`],
    ["an empty entry", `a=${PORTFOLIO},`],
    ["a development key", `a=${PORTFOLIO},b=and_dev_local`],
  ])("reports the whole setting as invalid, with %s", async (_name, value) => {
    const { worker, upstream } = setup();
    // The single key is present and must not be used instead.
    const broken = { ...several(value), ANDERSEND_API_KEY: KEY };
    const session = await (await worker.fetch(await request("/bff/session"), broken)).json();
    expect(session).toMatchObject({
      apiConfigured: false,
      projects: [],
      missingConfig: ["ANDERSEND_API_KEYS"],
    });
    expect((await worker.fetch(await request("/bff/v1/stats"), broken)).status).toBe(503);
    expect(upstream).not.toHaveBeenCalled();
  });
});

describe("state-changing requests", () => {
  const accepted = () => Response.json({ id: "email_1", status: "queued" }, { status: 202 });

  it("forwards a same-origin write with only the fields sent", async () => {
    const { worker, upstream } = setup(accepted);
    const response = await worker.fetch(
      await write("/bff/v1/emails", email, { "Idempotency-Key": "abc-1" }),
      env(),
    );
    expect(response.status).toBe(202);
    const init = upstream.mock.calls[0]![1]!;
    expect(JSON.parse(String(init.body))).toEqual(email);
    expect(new Headers(init.headers).get("Idempotency-Key")).toBe("abc-1");
  });

  it("rejects a send with an unknown field instead of forwarding or dropping it", async () => {
    const { worker, upstream } = setup(accepted);
    const response = await worker.fetch(
      await write("/bff/v1/emails", { ...email, projectId: "other" }),
      env(),
    );
    expect(response.status).toBe(422);
    expect(upstream).not.toHaveBeenCalled();
  });

  it("does not inject schema defaults into a template update", async () => {
    const template = {
      id: "tpl_1",
      projectId: "p",
      name: "New",
      slug: "new",
      subject: "s",
      html: "h",
      text: "t",
      variables: { name: "x" },
      createdAt: "2026-01-01",
      updatedAt: "2026-01-01",
    };
    const { worker, upstream } = setup(() => Response.json(template));
    const original = await write("/bff/v1/templates/tpl_1", { name: "New" });
    await worker.fetch(new Request(original, { method: "PUT" }), env());
    expect(JSON.parse(String(upstream.mock.calls[0]![1]!.body))).toEqual({ name: "New" });
  });

  it.each([
    ["another origin", { Origin: "https://evil.example.com" }],
    ["no origin", { Origin: "" }],
    ["a form content type", { "Content-Type": "text/plain" }],
    ["no dashboard header", { "X-Andersend-Dashboard": "" }],
    ["a cross-site initiator", { "Sec-Fetch-Site": "cross-site" }],
    ["a sibling-subdomain initiator", { "Sec-Fetch-Site": "same-site" }],
  ])("refuses a write with %s", async (_name, headers) => {
    const { worker, upstream } = setup(accepted);
    const response = await worker.fetch(await write("/bff/v1/emails", email, headers), env());
    expect(response.status).toBe(403);
    expect(upstream).not.toHaveBeenCalled();
  });

  it.each([
    ["{", 400],
    ["[]", 400],
    [JSON.stringify({ to: [] }), 422],
    [JSON.stringify({ ...email, html: "x".repeat(1_600_000) }), 413],
  ])("rejects a bad body (%#)", async (body, status) => {
    const { worker, upstream } = setup(accepted);
    const response = await worker.fetch(await write("/bff/v1/emails", body), env());
    expect(response.status).toBe(status);
    expect(upstream).not.toHaveBeenCalled();
  });
});

describe("upstream failures", () => {
  const apiError = (status: number, message: string, headers?: Record<string, string>) => () =>
    Response.json(
      { error: { code: "internal_error", message, requestId: "r" } },
      { status, headers },
    );

  it.each([
    [apiError(401, "Invalid API key"), 502, "upstream_auth_failed"],
    [apiError(403, "lacks emails:content"), 403, "api_forbidden"],
    [apiError(404, "Email not found"), 404, "not_found"],
    [apiError(500, "SQL error near secret"), 502, "upstream_error"],
    [() => new Response(null, { status: 302 }), 502, "upstream_error"],
    [() => Response.json({ nope: true }), 502, "upstream_bad_response"],
    [() => new Response("<html>", { status: 503 }), 502, "upstream_error"],
  ])("maps failure %#", async (respond, status, expected) => {
    const { worker } = setup(respond);
    const response = await worker.fetch(await request("/bff/v1/stats"), env());
    expect(response.status).toBe(status);
    const text = await response.text();
    expect(JSON.parse(text).error.code).toBe(expected);
    expect(text).not.toContain("SQL");
  });

  it("keeps the sending limit's Retry-After", async () => {
    const { worker } = setup(apiError(429, "Too many", { "Retry-After": "42" }));
    const response = await worker.fetch(await write("/bff/v1/emails", email), env());
    expect(response.status).toBe(429);
    expect(response.headers.get("Retry-After")).toBe("42");
  });

  it("times out, and says a write may still have been applied", async () => {
    const { worker } = setup(
      (_url, init) =>
        new Promise<Response>((_, reject) => {
          init.signal!.addEventListener("abort", () => reject(init.signal!.reason));
        }),
      { timeoutMs: 20 },
    );
    const response = await worker.fetch(await write("/bff/v1/emails", email), env());
    expect(response.status).toBe(504);
    expect(await response.text()).toContain("may still have been applied");
  });

  it("never echoes or logs the credential, token or upstream text", async () => {
    const token = await access.token();
    const { worker, logs } = setup(apiError(403, `key ${KEY} and and_other1_abcdef rejected`));
    const response = await worker.fetch(await request("/bff/v1/stats", { token }), env());
    const output = `${await response.text()}${JSON.stringify(logs)}`;
    expect(output).not.toContain("SECRET");
    expect(output).not.toContain("and_other1_abcdef");
    expect(JSON.stringify(logs)).not.toContain(token);
    expect(JSON.stringify(logs)).not.toContain("rejected");
    expect(logs[0]).toMatchObject({ route: "stats", status: 403 });

    const thrown = setup(() => {
      throw new Error(`connect failed with Bearer ${KEY}`);
    });
    const failed = await thrown.worker.fetch(await request("/bff/v1/stats"), env());
    expect(`${await failed.text()}${JSON.stringify(thrown.logs)}`).not.toContain("SECRET");
  });

  it("does not call the API without a usable credential", async () => {
    for (const overrides of [
      { ANDERSEND_API_KEY: undefined },
      { ANDERSEND_API_KEY: "and_dev_local" },
      { ANDERSEND_API_URL: "http://api.example.com" },
    ]) {
      const { worker, upstream } = setup();
      const response = await worker.fetch(await request("/bff/v1/stats"), env(overrides));
      expect(response.status).toBe(503);
      expect(upstream).not.toHaveBeenCalled();
    }
  });
});
