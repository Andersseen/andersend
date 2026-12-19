// Same shape as an Analog/Nitro server route: src/server/routes/api/contact.post.ts
import { createError, defineEventHandler, readBody } from "h3";
import { AndersendSendError, createAndersendClient } from "@andersseen/andersend";

export default defineEventHandler(async (event) => {
  const andersend = createAndersendClient({
    apiKey: process.env["ANDERSEND_API_KEY"] ?? "",
    baseUrl: process.env["ANDERSEND_BASE_URL"],
  });
  const { name, email, message, submissionId } = await readBody<Record<string, string>>(event);
  try {
    const { id } = await andersend.send({
      to: "owner@example.com",
      replyTo: email,
      subject: `Contact from ${name}`,
      text: message ?? "",
      idempotencyKey: `contact:${submissionId}`,
    });
    return { ok: true, id };
  } catch (error) {
    throw createError({
      statusCode: error instanceof AndersendSendError && error.retryable ? 503 : 502,
      statusMessage: "Could not send your message",
    });
  }
});
