import {
  createAndersendClient,
  AndersendRateLimitError,
  AndersendSendError,
  type AndersendClient,
  type EmailSender,
  type EmailStatus,
  type EmailStatusResponse,
  type SendMessage,
} from "@andersseen/andersend";
import assert from "node:assert/strict";
import { startMockApi } from "../../../lib/mock-api.mjs";

const api = await startMockApi();
const client: AndersendClient = createAndersendClient({
  apiKey: "and_test_sender",
  baseUrl: api.baseUrl,
});
const sender: EmailSender = client; // structural compatibility

const message: SendMessage = {
  to: "user@example.com",
  subject: "Code",
  text: "123456",
  sensitive: true,
  expiresInSeconds: 600,
  idempotencyKey: "nodenext:1",
};
const { id } = await sender.send(message);
const status: EmailStatusResponse = await client.emails.getStatus(id);
const known: EmailStatus = status.status;
assert.equal(known, "delivery_unknown");
assert.equal(api.requests[0]?.body.sensitive, true);

const error = await client
  .send({ ...message, subject: "RATE", idempotencyKey: undefined })
  .catch((e: unknown) => e);
assert.ok(error instanceof AndersendRateLimitError && error instanceof AndersendSendError);
const wait: number | undefined = error.retryAfterSeconds;
assert.equal(wait, undefined);

// @ts-expect-error `sensitive` must be boolean
const bad: SendMessage = { ...message, sensitive: "yes" };
void bad;

await api.close();
console.log("ts-nodenext ok");
