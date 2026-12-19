import assert from "node:assert/strict";
import { createApp, toWebHandler } from "h3";
import { startMockApi } from "../../../lib/mock-api.mjs";

const api = await startMockApi();
process.env["ANDERSEND_API_KEY"] = "and_test_sender";
process.env["ANDERSEND_BASE_URL"] = api.baseUrl;
const { default: contact } = await import("./contact.post.js");

const app = createApp().use("/api/contact", contact);
const handler = toWebHandler(app);
const post = (payload: object) =>
  handler(
    new Request("http://site.test/api/contact", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    }),
  );

const form = { name: "Ada", email: "ada@example.com", message: "Hi", submissionId: "s1" };
const first = await post(form);
assert.equal(first.status, 200);
const second = await post(form); // double submit
const [a, b] = [await first.json(), await second.json()];
assert.equal(a.id, b.id, "double submit must resolve to one email through the idempotency key");
assert.equal(api.requests.filter((r) => r.method === "POST").length, 2);
assert.ok(api.requests.every((r) => r.headers["idempotency-key"] === "contact:s1"));
assert.equal(api.requests[0]?.body.replyTo, "ada@example.com");

// A transient API failure becomes a generic 503 with no upstream details.
const failing = await post({ ...form, name: "BOOM", submissionId: "s2" });
assert.equal(failing.status, 503);
assert.doesNotMatch(await failing.text(), /andersend|BOOM|and_test|provider_error/i);
await api.close();
console.log("analog-route ok");
