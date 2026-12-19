import assert from "node:assert/strict";
import { createAndersendClient } from "@andersseen/andersend";
import { startMockApi } from "../../../lib/mock-api.mjs";
import type { EmailSender as ForgeEmailSender } from "./forge-email-sender.js";

// ForgeCMS owns `ForgeEmailSender` and never imports Andersend. The composition root wires the
// SDK in. The assignment below fails to COMPILE if the SDK stops being structurally compatible.
const api = await startMockApi();
const sender: ForgeEmailSender = createAndersendClient({
  apiKey: "and_test_sender",
  baseUrl: api.baseUrl,
});

const { id } = await sender.send({
  to: "editor@example.com",
  subject: "Verify your email",
  text: "Open https://cms.example.com/verify?t=abc",
  sensitive: true,
  expiresInSeconds: 900,
  idempotencyKey: "verify:user-1:token-9",
});
assert.match(id, /^email_/);
const sent = api.requests[0]!;
assert.equal(sent.body.sensitive, true, "adapter must not drop `sensitive`");
assert.equal(sent.body.expiresInSeconds, 900, "adapter must not drop `expiresInSeconds`");
assert.equal(sent.headers["idempotency-key"], "verify:user-1:token-9");
await api.close();
console.log("forgecms-adapter ok");
