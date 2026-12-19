// Plain Node.js ESM, no transpiler, importing the INSTALLED package by name.
import assert from "node:assert/strict";
import {
  createAndersendClient,
  AndersendApiError,
  AndersendAuthError,
  AndersendConfigError,
  AndersendInvalidInputError,
  AndersendProviderError,
  AndersendRateLimitError,
  AndersendSendError,
  EMAIL_STATUSES,
} from "@andersseen/andersend";
import { startMockApi } from "../../lib/mock-api.mjs";

const api = await startMockApi();
const sender = createAndersendClient({
  apiKey: "and_test_sender",
  baseUrl: api.baseUrl,
  timeoutMs: 300,
});
const message = { to: "user@example.com", subject: "Hello", text: "Hi there" };

// send(): accepted, with idempotency forwarding and de-duplication.
const first = await sender.send({ ...message, idempotencyKey: "welcome:1" });
const again = await sender.send({ ...message, idempotencyKey: "welcome:1" });
assert.equal(first.id, again.id, "same idempotency key must resolve to one email");
assert.equal(api.requests.at(-1).headers["idempotency-key"], "welcome:1");

// Sensitive options are forwarded verbatim.
const auth = await sender.send({
  ...message,
  subject: "Your code",
  sensitive: true,
  expiresInSeconds: 600,
  from: "Auth <auth@example.com>",
  replyTo: "help@example.com",
  idempotencyKey: "verify:1",
});
const sentBody = api.requests.at(-1).body;
assert.equal(sentBody.sensitive, true);
assert.equal(sentBody.expiresInSeconds, 600);
assert.equal(sentBody.from, "Auth <auth@example.com>");
assert.equal(sentBody.replyTo, "help@example.com");
assert.deepEqual(sentBody.to, ["user@example.com"]);

// Restricted sender key: status works, wider reads are forbidden.
const status = await sender.emails.getStatus(auth.id);
assert.equal(status.status, "delivery_unknown");
assert.ok(EMAIL_STATUSES.includes(status.status));
assert.equal(status.sensitive, true);
assert.equal("to" in status, false, "status must not expose recipients");
await assert.rejects(sender.emails.get(auth.id), (e) => {
  assert.ok(e instanceof AndersendApiError);
  assert.equal(e.status, 403);
  return true;
});
await assert.rejects(sender.emails.getStatus("email_missing"), (e) => e.status === 404);

// Typed errors: identity holds in the compiled artifact.
await assert.rejects(
  createAndersendClient({ apiKey: "nope", baseUrl: api.baseUrl }).send(message),
  (e) =>
    e instanceof AndersendAuthError &&
    e instanceof AndersendSendError &&
    e.status === 401 &&
    !e.retryable,
);
await assert.rejects(sender.send({ ...message, subject: "RATE" }), (e) => {
  assert.ok(e instanceof AndersendRateLimitError);
  assert.equal(e.retryAfterSeconds, undefined, "missing Retry-After must not become 0");
  return true;
});
await assert.rejects(
  sender.send({ ...message, subject: "RATE30" }),
  (e) => e instanceof AndersendRateLimitError && e.retryAfterSeconds === 30,
);
await assert.rejects(
  sender.send({ ...message, subject: "BOOM" }),
  (e) => e instanceof AndersendProviderError && e.retryable && e.status === 503,
);
await assert.rejects(
  sender.send({ ...message, subject: "BADJSON" }),
  (e) => e instanceof AndersendProviderError && e.code === "bad_response" && !e.retryable,
);
await assert.rejects(
  sender.send({ ...message, subject: "Different", idempotencyKey: "welcome:1" }),
  (e) => e instanceof AndersendInvalidInputError && e.status === 409 && e.code === "conflict",
);
await assert.rejects(
  sender.send({ ...message, to: "not-an-address" }),
  (e) => e instanceof AndersendInvalidInputError && e.fields.includes("to"),
);
await assert.rejects(
  sender.send({ ...message, sensitive: true, expiresInSeconds: 999_999 }),
  (e) => e instanceof AndersendInvalidInputError && e.fields.includes("expiresInSeconds"),
);
const timedOut = await sender.send({ ...message, subject: "SLOW" }).catch((e) => e);
assert.ok(timedOut instanceof AndersendProviderError);
assert.equal(timedOut.code, "timeout");
assert.match(timedOut.message, /same idempotencyKey/);
assert.throws(() => createAndersendClient({ apiKey: "" }), AndersendConfigError);
assert.throws(
  () => createAndersendClient({ apiKey: "k", baseUrl: "http://api.example.com" }),
  AndersendConfigError,
);

// The API key must never appear in any error text.
for (const key of ["nope", "and_test_sender"]) {
  const e = await createAndersendClient({ apiKey: key, baseUrl: api.baseUrl })
    .send({ ...message, subject: "BOOM" })
    .catch((x) => x);
  assert.ok(!JSON.stringify({ m: e.message, s: e.stack?.split("\n")[0] }).includes(key));
}

await api.close();
console.log(`node-esm ok (node ${process.version})`);
