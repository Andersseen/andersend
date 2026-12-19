// Deterministic fake of the Andersend HTTP API for consumer tests. `handle()` is a pure
// Request -> Response function (also used as Miniflare's outbound service); `startMockApi()` wraps
// it in a real local HTTP server. No real email is ever sent and no network is touched.
export const KEYS = {
  and_test_sender: ["emails:send", "emails:status"],
  and_test_admin: ["emails:send", "emails:status", "emails:read", "emails:content"],
};

export function createMockApi() {
  const requests = [];
  const byIdempotency = new Map();
  const emails = new Map();
  let counter = 0;

  const json = (body, status = 200, headers = {}) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json", ...headers },
    });
  const err = (status, code, message, headers) =>
    json({ error: { code, message, requestId: `req_${status}` } }, status, headers);

  async function handle(request) {
    const url = new URL(request.url);
    const text = request.method === "GET" ? "" : await request.text();
    const body = text ? JSON.parse(text) : undefined;
    requests.push({
      method: request.method,
      path: url.pathname,
      headers: Object.fromEntries(request.headers),
      body,
    });

    const key = (request.headers.get("authorization") ?? "").replace(/^Bearer /, "");
    const scopes = KEYS[key];
    if (!scopes) return err(401, "unauthorized", "Invalid API key");
    const need = (scope) =>
      scopes.includes(scope) ? null : err(403, "forbidden", `Missing scope ${scope}`);

    if (request.method === "POST" && url.pathname === "/v1/emails") {
      const denied = need("emails:send");
      if (denied) return denied;
      if (body.subject === "RATE") return err(429, "internal_error", "slow down");
      if (body.subject === "RATE30") {
        return err(429, "internal_error", "slow down", { "Retry-After": "30" });
      }
      if (String(body.subject).endsWith("BOOM")) return err(503, "provider_unavailable", "down");
      if (body.subject === "BADJSON") return new Response("<html>oops</html>", { status: 200 });
      if (body.subject === "SLOW") return new Promise(() => {}); // never answers: timeout tests
      const idem = request.headers.get("idempotency-key");
      const fingerprint = JSON.stringify(body);
      if (idem && byIdempotency.has(idem)) {
        const prior = byIdempotency.get(idem);
        if (prior.fingerprint !== fingerprint) return err(409, "conflict", "key reused");
        return json({ id: prior.id, status: "queued" }, 202);
      }
      const id = `email_${++counter}`;
      emails.set(id, {
        sensitive: body.sensitive === true,
        expiresInSeconds: body.expiresInSeconds,
      });
      if (idem) byIdempotency.set(idem, { id, fingerprint });
      return json({ id, status: "queued" }, 202);
    }

    const match = url.pathname.match(/^\/v1\/emails\/([^/]+)(\/status)?$/);
    if (request.method === "GET" && match) {
      const stored = emails.get(match[1]);
      if (match[2]) {
        const denied = need("emails:status");
        if (denied) return denied;
        if (!stored) return err(404, "not_found", "Email not found");
        return json({
          id: match[1],
          status: "delivery_unknown",
          sensitive: stored.sensitive,
          expiresAt: null,
          errorCode: null,
          queuedAt: "2026-01-01T00:00:00.000Z",
          sentAt: null,
          deliveredAt: null,
          failedAt: null,
          updatedAt: "2026-01-01T00:00:01.000Z",
        });
      }
      const denied = need("emails:read");
      if (denied) return denied;
    }
    return err(404, "not_found", "Not found");
  }

  return { handle, requests };
}

export async function startMockApi() {
  const { createServer } = await import("node:http");
  const api = createMockApi();
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const request = new Request(`http://${req.headers.host}${req.url}`, {
      method: req.method,
      headers: req.headers,
      body: ["GET", "HEAD"].includes(req.method) ? undefined : Buffer.concat(chunks),
    });
    const response = await api.handle(request);
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    requests: api.requests,
    close: () => {
      server.closeAllConnections?.();
      return new Promise((resolve) => server.close(resolve));
    },
  };
}
