import {
  buildPaginationMeta,
  emailListQuerySchema,
  sendEmailRequestSchema,
} from "@andersseen/contracts";
import {
  getEmailByIdempotencyKey,
  getEmailById,
  getTemplateBySlug,
  insertEmail,
  insertEmailEvent,
  listEmailEvents,
  listEmails,
} from "@andersseen/database";
import { renderTemplate, type EmailJob } from "@andersseen/email-core";
import { Hono } from "hono";
import { AppError } from "../lib/errors";
import { resolveEmailConfig } from "../lib/config";
import { validate } from "../lib/validation";
import type { AppEnv } from "../types";

export const emailsRoute = new Hono<AppEnv>();

emailsRoute.post("/", validate("json", sendEmailRequestSchema), async (c) => {
  const projectId = c.get("projectId");
  const input = c.req.valid("json");

  // Fail closed before persisting or queueing anything with unusable provider configuration.
  const config = resolveEmailConfig(c.env);
  if (!config.valid) {
    console.error(
      JSON.stringify({
        level: "error",
        message: "Rejecting send: email configuration invalid",
        requestId: c.get("requestId"),
        projectId,
        issues: config.issues,
      }),
    );
    throw new AppError("provider_unavailable", "Email sending is not available right now");
  }

  const from = input.from ?? config.defaultFrom;
  const decision = config.senderPolicy.evaluate(from);
  if (!decision.allowed) {
    throw new AppError(
      decision.reason === "malformed" ? "validation_error" : "forbidden",
      decision.reason === "malformed"
        ? "`from` is not a valid email address"
        : "This sender address is not permitted for this deployment",
    );
  }

  const idempotencyKey = c.req.header("Idempotency-Key") ?? null;

  if (idempotencyKey) {
    const existing = await getEmailByIdempotencyKey(c.env.DB, projectId, idempotencyKey);
    if (existing) {
      return c.json({ id: existing.id, status: existing.status }, 202);
    }
  }

  let templateId: string | null = null;
  let templateSlug: string | null = null;
  let subject = input.subject ?? "";
  let html = input.html ?? "";
  let text = input.text ?? "";

  if (input.template) {
    const template = await getTemplateBySlug(c.env.DB, projectId, input.template);
    if (!template) {
      throw new AppError("validation_error", `Unknown template: ${input.template}`);
    }

    templateId = template.id;
    templateSlug = template.slug;
    const rendered = renderTemplate(template, { ...template.variables, ...input.variables });
    subject = input.subject ?? rendered.subject;
    html = input.html ?? rendered.html;
    text = input.text ?? rendered.text;
  }

  const email = await insertEmail(c.env.DB, {
    projectId,
    idempotencyKey,
    from,
    to: input.to,
    cc: input.cc ?? [],
    bcc: input.bcc ?? [],
    replyTo: input.replyTo ?? null,
    subject,
    templateId,
    templateSlug,
    variables: input.variables ?? null,
    html,
    text,
  });

  await insertEmailEvent(c.env.DB, email.id, "queued");

  const job: EmailJob = { emailId: email.id, projectId, requestId: c.get("requestId") };
  await c.env.EMAIL_QUEUE.send(job);

  // No recipients, subject or body in logs: IDs are enough to correlate with the stored record.
  console.log(
    JSON.stringify({
      level: "info",
      message: "Email accepted and queued",
      requestId: c.get("requestId"),
      projectId,
      emailId: email.id,
      provider: config.provider,
    }),
  );

  return c.json({ id: email.id, status: email.status }, 202);
});

emailsRoute.get("/", validate("query", emailListQuerySchema), async (c) => {
  const query = c.req.valid("query");
  const projectId = c.get("projectId");
  const { data, total } = await listEmails(c.env.DB, projectId, query);

  return c.json({
    data,
    pagination: buildPaginationMeta(query.page, query.pageSize, total),
  });
});

emailsRoute.get("/:id", async (c) => {
  const email = await getEmailById(c.env.DB, c.get("projectId"), c.req.param("id"));
  if (!email) throw new AppError("not_found", "Email not found");
  return c.json(email);
});

emailsRoute.get("/:id/events", async (c) => {
  const email = await getEmailById(c.env.DB, c.get("projectId"), c.req.param("id"));
  if (!email) throw new AppError("not_found", "Email not found");

  const events = await listEmailEvents(c.env.DB, email.id);
  return c.json({ data: events });
});
