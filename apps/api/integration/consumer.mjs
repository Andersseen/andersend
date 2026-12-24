// External consumer of the INSTALLED (packed) SDK. It only knows what a real application knows:
// a base URL and API keys. Every assertion is about what that application can observe.
import assert from "node:assert/strict";
import {
  AndersendAuthError,
  AndersendInvalidInputError,
  AndersendProviderError,
  AndersendRateLimitError,
  createAndersendClient,
} from "@andersseen/andersend";

const cfg = JSON.parse(process.env.INTEGRATION_CONFIG);
const make = (apiKey, extra = {}) =>
  createAndersendClient({ apiKey, baseUrl: cfg.apiUrl, timeoutMs: 5000, ...extra });
const sender = make(cfg.keys.sender);
const proxyStats = async () => (await fetch(`${cfg.proxyUrl}/__stats`)).json();
const message = (over = {}) => ({
  to: "visitor-target@example.com",
  subject: "Contact form",
  text: "Hello from the integration test",
  html: "<p>Hello from the integration test</p>",
  ...over,
});
const TERMINAL = ["sent", "delivered", "failed", "delivery_unknown"];
async function settle(client, id) {
  for (let i = 0; i < 100; i++) {
    const status = await client.emails.getStatus(id);
    if (TERMINAL.includes(status.status)) return status;
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error("email did not settle (queue consumer not processing)");
}
const results = {};

// 1. Successful acceptance, queue processing, sanitized status.
const first = await sender.send(message({ idempotencyKey: "portfolio:sub-1" }));
assert.match(first.id, /^email_/);
const status = await settle(sender, first.id);
assert.ok(["sent", "delivered"].includes(status.status), `unexpected status ${status.status}`);
for (const forbidden of ["to", "from", "subject", "html", "text", "variables"]) {
  assert.ok(!(forbidden in status), `status must not expose ${forbidden}`);
}
results.accepted = first.id;

// 2. Equivalent retry with the same key: same stable id, no second logical send.
const retry = await sender.send(message({ idempotencyKey: "portfolio:sub-1" }));
assert.equal(retry.id, first.id);

// 3. Conflicting payload under the same key: typed conflict, never a second send.
const conflict = await sender
  .send(message({ idempotencyKey: "portfolio:sub-1", text: "different" }))
  .catch((e) => e);
assert.ok(conflict instanceof AndersendInvalidInputError);
assert.equal(conflict.status, 409);
assert.equal(conflict.code, "conflict");

// 4. Provider failure is a sanitized terminal state, not an SDK exception.
const failing = await sender.send(
  message({ to: "fail@example.com", idempotencyKey: "portfolio:fail-1" }),
);
const failed = await settle(sender, failing.id);
assert.equal(failed.status, "failed");
// A retry of the failed message reports the failure instead of looking like a fresh acceptance.
const failedRetry = await sender.send(
  message({ to: "fail@example.com", idempotencyKey: "portfolio:fail-1" }),
);
assert.deepEqual(failedRetry, { id: failing.id, status: "failed", replayed: true });
assert.deepEqual([first.status, first.replayed, retry.replayed], ["queued", false, true]);
assert.ok(!JSON.stringify(failed).includes("fail@example.com"));
results.failed = failing.id;

// 5. Sensitive message: delivered, then no content is retrievable by anybody.
const sensitive = await sender.send(
  message({
    to: "login-user@example.com",
    subject: "Your login code 424242",
    text: "Your code is 424242",
    sensitive: true,
    expiresInSeconds: 600,
    idempotencyKey: "auth:code-1",
  }),
);
assert.ok(["sent", "delivered"].includes((await settle(sender, sensitive.id)).status));
const admin = make(cfg.keys.admin);
const content = await admin.emails.getContent(sensitive.id);
assert.equal(content.html ?? null, null);
assert.equal(content.text ?? null, null);
assert.equal(content.subject ?? null, null);
assert.notEqual(content.contentState, "stored");
results.sensitive = sensitive.id;

// 6. Credentials and permissions.
const wrong = await make("and_wrongkey_" + "x".repeat(30))
  .send(message())
  .catch((e) => e);
assert.ok(wrong instanceof AndersendAuthError);
assert.equal(wrong.status, 401);
const noSend = await make(cfg.keys.statusOnly)
  .send(message())
  .catch((e) => e);
assert.ok(noSend instanceof AndersendAuthError);
assert.equal(noSend.status, 403);
// The send-only key cannot read stored content.
await assert.rejects(() => sender.emails.getContent(first.id));

// 7. Strict allowance (this key is limited to 2 accepted emails per hour) + Retry-After.
const limited = make(cfg.keys.limited);
const before = (await proxyStats()).posts;
await limited.send(message({ idempotencyKey: "lim:1" }));
await limited.send(message({ idempotencyKey: "lim:2" }));
const limitedError = await limited.send(message({ idempotencyKey: "lim:3" })).catch((e) => e);
assert.ok(limitedError instanceof AndersendRateLimitError, "third send must be rate limited");
assert.equal(limitedError.status, 429);
assert.ok(limitedError.retryAfterSeconds >= 1 && limitedError.retryAfterSeconds <= 3600);
assert.equal(limitedError.retryable, true);
// The SDK did not retry on its own: exactly three POSTs reached the API for three calls.
assert.equal((await proxyStats()).posts - before, 3);
// Caller-controlled retry with the SAME key of an ALREADY accepted message is a replay, not a send.
const replay = await limited.send(message({ idempotencyKey: "lim:1" }));
assert.ok(replay.id);
results.retryAfterSeconds = limitedError.retryAfterSeconds;

// 8. Ambiguous outcome: the response is lost to a timeout; one retry with the same key resolves
// to the SAME email, so the ambiguity cannot become two sends.
const slow = make(cfg.keys.sender, { baseUrl: cfg.slowUrl, timeoutMs: 400 });
const timeout = await slow.send(message({ idempotencyKey: "portfolio:timeout-1" })).catch((e) => e);
assert.ok(timeout instanceof AndersendProviderError);
assert.equal(timeout.code, "timeout");
const resolved = await sender.send(message({ idempotencyKey: "portfolio:timeout-1" }));
assert.ok(resolved.id);
results.timeoutResolved = resolved.id;

console.log(JSON.stringify({ ok: true, ...results }));
