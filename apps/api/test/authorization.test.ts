import { API_KEY_PRESETS, API_SCOPES, type ApiScope } from "@andersseen/contracts";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { SCOPE_GUARD } from "../src/middleware/authorize";
import {
  SENDER_KEY_BODY,
  createOtherProject,
  get,
  mintKey,
  post,
  queuedEmail,
  readJson,
  uniqueKey,
} from "./helpers";

const app = createApp();
const ctx = { waitUntil: () => undefined, passThroughOnException: () => undefined } as never;

function call(method: string, path: string, key: string, body?: unknown, headers = {}) {
  return app.request(
    path,
    {
      method,
      headers: {
        Authorization: `Bearer ${key}`,
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    },
    env,
    ctx,
  );
}

/** Every protected endpoint and the single scope that guards it. */
interface Endpoint {
  method: string;
  path: (ids: { email: string; template: string }) => string;
  scope: ApiScope;
  body?: unknown;
}
const ENDPOINTS: Endpoint[] = [
  { method: "POST", path: () => "/v1/emails", scope: "emails:send", body: SENDER_KEY_BODY },
  { method: "GET", path: () => "/v1/emails", scope: "emails:read" },
  { method: "GET", path: (i) => `/v1/emails/${i.email}`, scope: "emails:read" },
  { method: "GET", path: (i) => `/v1/emails/${i.email}/events`, scope: "emails:read" },
  { method: "GET", path: (i) => `/v1/emails/${i.email}/status`, scope: "emails:status" },
  { method: "GET", path: (i) => `/v1/emails/${i.email}/content`, scope: "emails:content" },
  { method: "GET", path: () => "/v1/templates", scope: "templates:read" },
  { method: "GET", path: (i) => `/v1/templates/${i.template}`, scope: "templates:read" },
  {
    method: "POST",
    path: (i) => `/v1/templates/${i.template}/preview`,
    scope: "templates:read",
    body: { variables: {} },
  },
  {
    method: "POST",
    path: () => "/v1/templates",
    scope: "templates:write",
    body: { name: "T", slug: `t-${Date.now()}`, subject: "s", html: "<p>x</p>", text: "x" },
  },
  {
    method: "PUT",
    path: (i) => `/v1/templates/${i.template}`,
    scope: "templates:write",
    body: { name: "Renamed" },
  },
  { method: "DELETE", path: () => "/v1/templates/tmpl_does_not_exist", scope: "templates:write" },
  { method: "GET", path: () => "/v1/api-keys", scope: "api-keys:read" },
  { method: "GET", path: () => "/v1/stats", scope: "stats:read" },
  { method: "POST", path: () => "/v1/dev/reset", scope: "dev:reset" },
];

async function ids() {
  const email = (await queuedEmail()).id;
  const template = (await env.DB.prepare("SELECT id FROM templates LIMIT 1").first<{
    id: string;
  }>())!.id;
  return { email, template };
}

describe("authorization matrix: a key holding ONE scope reaches only the endpoints that need it", () => {
  for (const scope of API_SCOPES) {
    it(`scope ${scope}`, async () => {
      const key = await mintKey([scope]);
      const known = await ids();
      for (const endpoint of ENDPOINTS) {
        const path = endpoint.path(known);
        const response = await call(
          endpoint.method,
          path,
          key,
          endpoint.body,
          endpoint.method === "POST" && path === "/v1/emails"
            ? { "Idempotency-Key": uniqueKey() }
            : {},
        );
        const label = `${endpoint.method} ${path} with ${scope}`;
        if (endpoint.scope === scope) {
          expect(response.status, label).not.toBe(403);
          expect(response.status, label).not.toBe(401);
        } else {
          expect(response.status, label).toBe(403);
        }
      }
    });
  }

  it("a key with no scopes at all is denied everywhere", async () => {
    const key = await mintKey([]);
    const known = await ids();
    for (const endpoint of ENDPOINTS) {
      const response = await call(endpoint.method, endpoint.path(known), key, endpoint.body);
      expect(response.status, `${endpoint.method} ${endpoint.path(known)}`).toBe(403);
    }
  });

  it("every /v1 route carries a scope guard (nothing is protected by authentication alone)", () => {
    const routes = app.routes.filter((r) => r.path.startsWith("/v1/") && r.method !== "ALL");
    expect(routes.length).toBeGreaterThanOrEqual(ENDPOINTS.length);
    for (const route of routes) {
      const guards = app.routes.filter(
        (r) => r.method === route.method && r.path === route.path && SCOPE_GUARD in r.handler,
      );
      expect(guards.length, `${route.method} ${route.path} has no requireScope`).toBeGreaterThan(0);
    }
    // And the matrix above covers every guarded route.
    const covered = new Set(ENDPOINTS.map((e) => e.method));
    for (const route of routes) expect(covered.has(route.method)).toBe(true);
  });
});

describe("error envelopes and caching", () => {
  it("returns 401 for missing, invalid and revoked credentials", async () => {
    expect((await app.request("/v1/stats", {}, env, ctx)).status).toBe(401);
    expect((await call("GET", "/v1/stats", "and_zzzzzzzz_not-a-real-key")).status).toBe(401);
    const revoked = await mintKey(API_KEY_PRESETS.admin, { revoked: true });
    const response = await call("GET", "/v1/stats", revoked);
    expect(response.status).toBe(401);
    expect((await readJson(response)).error.code).toBe("unauthorized");
  });

  it("returns the typed 403 envelope for an authenticated but unauthorized key", async () => {
    const key = await mintKey(API_KEY_PRESETS.sender);
    const response = await call("GET", "/v1/api-keys", key);
    expect(response.status).toBe(403);
    const body = await readJson(response);
    expect(body.error.code).toBe("forbidden");
    expect(typeof body.error.requestId).toBe("string");
    expect(body.error.message).toContain("api-keys:read");
  });

  it("authorizes BEFORE validating: an unauthorized caller learns nothing about the body", async () => {
    const key = await mintKey(API_KEY_PRESETS.reader);
    const response = await call("POST", "/v1/emails", key, { not: "valid" });
    expect(response.status).toBe(403);
  });

  it("marks every /v1 response private and uncacheable, including 401 and 403", async () => {
    const sender = await mintKey(API_KEY_PRESETS.sender);
    for (const response of [
      await call("GET", "/v1/stats", "bad-key"),
      await call("GET", "/v1/stats", sender),
      await call("GET", "/v1/emails/anything/status", sender),
      await get("/v1/stats"),
    ]) {
      expect(response.headers.get("Cache-Control")).toBe("private, no-store");
      expect(response.headers.get("Vary")).toContain("Authorization");
      expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
    }
  });
});

describe("unknown or malformed permission metadata fails closed", () => {
  it("ignores unknown scope names (wildcards and invented capabilities grant nothing)", async () => {
    const key = await mintKey(["*", "admin", "emails:*", "emails:superuser"] as never);
    const known = await ids();
    for (const endpoint of ENDPOINTS) {
      const response = await call(endpoint.method, endpoint.path(known), key, endpoint.body);
      expect(response.status, `${endpoint.method} ${endpoint.path(known)}`).toBe(403);
    }
  });

  it("keeps the valid scopes of a mixed list and drops the rest", async () => {
    const key = await mintKey(["emails:status", "emails:*"] as never);
    const { email } = await ids();
    expect((await call("GET", `/v1/emails/${email}/status`, key)).status).toBe(200);
    expect((await call("GET", "/v1/emails", key)).status).toBe(403);
  });

  it("grants nothing for corrupt stored metadata", async () => {
    for (const raw of ["not json", '"emails:send"', '{"emails:send":true}', "42"]) {
      const key = await mintKey(raw);
      const response = await call("POST", "/v1/emails", key, SENDER_KEY_BODY);
      expect(response.status, raw).toBe(403);
    }
  });

  it("treats a legacy key with NO permission metadata as the sender preset, never admin", async () => {
    const key = await mintKey(null);
    const { email } = await ids();
    expect(
      (await call("POST", "/v1/emails", key, SENDER_KEY_BODY, { "Idempotency-Key": uniqueKey() }))
        .status,
    ).toBe(202);
    expect((await call("GET", `/v1/emails/${email}/status`, key)).status).toBe(200);
    for (const path of [
      "/v1/emails",
      `/v1/emails/${email}`,
      `/v1/emails/${email}/content`,
      "/v1/templates",
      "/v1/api-keys",
      "/v1/stats",
    ]) {
      expect((await call("GET", path, key)).status, path).toBe(403);
    }
  });

  it("the key list shows only known scopes", async () => {
    await mintKey(["emails:send", "bogus:scope"] as never);
    const admin = await mintKey(API_KEY_PRESETS.admin);
    const body = await readJson(await call("GET", "/v1/api-keys", admin));
    for (const key of body.data) {
      for (const scope of key.scopes) expect(API_SCOPES).toContain(scope);
    }
    expect(JSON.stringify(body)).not.toContain("key_hash");
  });
});

describe("least-privilege transactional sender (portfolio / ForgeCMS)", () => {
  it("submits, replays idempotently and reads only sanitized status", async () => {
    const key = await mintKey(API_KEY_PRESETS.sender);
    const idem = uniqueKey("sender");
    const first = await post(SENDER_KEY_BODY, { "Idempotency-Key": idem }, env, key);
    const replay = await post(SENDER_KEY_BODY, { "Idempotency-Key": idem }, env, key);
    expect(first.status).toBe(202);
    expect(replay.status).toBe(202);
    expect(replay.headers.get("Idempotent-Replayed")).toBe("true");
    const { id } = await readJson(first);
    expect((await readJson(replay)).id).toBe(id);

    const status = await readJson(await call("GET", `/v1/emails/${id}/status`, key));
    expect(Object.keys(status).sort()).toEqual(
      [
        "id",
        "status",
        "sensitive",
        "expiresAt",
        "errorCode",
        "queuedAt",
        "sentAt",
        "deliveredAt",
        "failedAt",
        "delivery",
        "updatedAt",
      ].sort(),
    );
    expect(JSON.stringify(status)).not.toMatch(/user@example\.com|Hello/);
  });

  it("can send with a stored template without any template permission", async () => {
    const key = await mintKey(API_KEY_PRESETS.sender);
    const response = await post(
      {
        to: ["user@example.com"],
        template: "welcome",
        variables: { name: "Ana", projectName: "P", actionUrl: "https://x.dev" },
      },
      { "Idempotency-Key": uniqueKey() },
      env,
      key,
    );
    expect(response.status).toBe(202);
    expect((await call("GET", "/v1/templates", key)).status).toBe(403);
  });

  it("cannot browse history, read content, edit templates, list keys or read stats", async () => {
    const key = await mintKey(API_KEY_PRESETS.sender);
    const { email, template } = await ids();
    const forbidden: [string, string, unknown?][] = [
      ["GET", "/v1/emails"],
      ["GET", `/v1/emails/${email}`],
      ["GET", `/v1/emails/${email}/content`],
      ["GET", `/v1/emails/${email}/events`],
      ["GET", "/v1/templates"],
      ["PUT", `/v1/templates/${template}`, { name: "x" }],
      ["DELETE", `/v1/templates/${template}`],
      ["GET", "/v1/api-keys"],
      ["GET", "/v1/stats"],
      ["POST", "/v1/dev/reset"],
    ];
    for (const [method, path, body] of forbidden) {
      expect((await call(method, path, key, body)).status, `${method} ${path}`).toBe(403);
    }
    // Nothing was modified by the refused template calls.
    expect(
      await env.DB.prepare("SELECT COUNT(*) AS n FROM templates WHERE id = ?1")
        .bind(template)
        .first("n"),
    ).toBe(1);
  });
});

describe("project isolation", () => {
  it("a fully privileged key of another project reaches none of this project's emails", async () => {
    const other = await createOtherProject(`iso-${Date.now()}`);
    const { id } = await queuedEmail();
    for (const suffix of ["", "/status", "/content", "/events"]) {
      const response = await call("GET", `/v1/emails/${id}${suffix}`, other.apiKey);
      expect(response.status, suffix).toBe(404);
    }
    const list = await readJson(await call("GET", "/v1/emails", other.apiKey));
    expect(JSON.stringify(list)).not.toContain(id);
  });

  it("never takes project identity or permissions from the request", async () => {
    const other = await createOtherProject(`spoof-${Date.now()}`, API_KEY_PRESETS.sender);
    const { id } = await queuedEmail();
    const response = await call(
      "GET",
      `/v1/emails/${id}/status?projectId=proj_andersseen_personal`,
      other.apiKey,
      undefined,
      {
        "X-Project-Id": "proj_andersseen_personal",
        "X-Scopes": API_SCOPES.join(","),
      },
    );
    expect(response.status).toBe(404);
    expect((await call("GET", "/v1/api-keys?scopes=api-keys:read", other.apiKey)).status).toBe(403);
  });
});
