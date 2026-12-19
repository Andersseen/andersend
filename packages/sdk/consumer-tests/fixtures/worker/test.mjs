// Bundles the Worker for the workerd target against the INSTALLED package, then runs it inside
// Miniflare (workerd) with outbound HTTP answered by the local mock. Nothing is deployed.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { build } from "esbuild";
import { Miniflare } from "miniflare";
import { createMockApi } from "../../lib/mock-api.mjs";

const out = "dist/worker.js";
await build({
  entryPoints: ["src/worker.ts"],
  bundle: true,
  format: "esm",
  platform: "neutral", // no Node builtins are resolvable: a node: import would fail the build
  mainFields: ["module", "main"],
  conditions: ["workerd", "worker", "browser"],
  target: "es2022",
  outfile: out,
  logLevel: "error",
});
const bundle = readFileSync(out, "utf8");
assert.ok(
  !/from\s*["']node:|require\(["']node:/.test(bundle),
  "bundle must not import node: modules",
);

const api = createMockApi();
const mf = new Miniflare({
  modules: true,
  script: bundle,
  scriptPath: out,
  compatibilityDate: "2025-01-01",
  bindings: { ANDERSEND_API_KEY: "and_test_sender" },
  outboundService: (request) => api.handle(request),
});
try {
  const sent = await mf.dispatchFetch("http://worker.test/send");
  assert.equal(sent.status, 202);
  const { id } = await sent.json();
  assert.match(id, /^email_/);
  const body = api.requests[0].body;
  assert.equal(body.sensitive, true);
  assert.equal(body.expiresInSeconds, 600);
  assert.equal(api.requests[0].headers["idempotency-key"], "worker:1");
  assert.equal(new URL(`https://x${api.requests[0].path}`).pathname, "/v1/emails");

  const status = await (await mf.dispatchFetch(`http://worker.test/status?id=${id}`)).json();
  assert.equal(status.status, "delivery_unknown");

  const limited = await (await mf.dispatchFetch("http://worker.test/send?subject=RATE30")).json();
  assert.deepEqual(limited, {
    name: "AndersendRateLimitError",
    code: "rate_limited",
    retryable: true,
    retryAfterSeconds: 30,
  });
  const noHeader = await (await mf.dispatchFetch("http://worker.test/send?subject=RATE")).json();
  assert.equal(noHeader.retryAfterSeconds, null);
} finally {
  await mf.dispose();
}
console.log("worker ok (workerd via miniflare)");
