import {
  DEFAULT_SENSITIVE_EXPIRES_IN_SECONDS,
  buildPaginationMeta,
  emailListQuerySchema,
  isValidIdempotencyKey,
  placeholderProblem,
  sendEmailRequestSchema,
  subjectProblem,
} from "@andersseen/contracts";
import {
  acceptEmail,
  findExhaustedAllowance,
  findIdempotentEmail,
  getEmailById,
  getEmailContentById,
  getEmailStatusById,
  getTemplateBySlug,
  listEmailEvents,
  listEmails,
} from "@andersseen/database";
import { emptyVariableNames, renderTemplate } from "@andersseen/email-core";
import { Hono } from "hono";
import { dispatchAccepted } from "../lib/dispatcher";
import { assertContentSize } from "../lib/content-size";
import { AppError } from "../lib/errors";
import {
  canonicalizeRequest,
  fingerprintRequest,
  fingerprintsEqual,
  resolveFingerprintKey,
} from "../lib/idempotency";
import { resolveEmailConfig } from "../lib/config";
import { acceptanceAllowances, enforceRequestLimit, rateLimitedError } from "../lib/send-limits";
import { validate } from "../lib/validation";
import { requireScope } from "../middleware/authorize";
import type { AppEnv } from "../types";

export const emailsRoute = new Hono<AppEnv>();

/**
 * Looks up the email previously accepted under this key. Same fingerprint -> that email (the
 * original id). Different fingerprint -> 409 with no message content. A row created before
 * fingerprints existed cannot be compared, so it is treated as a replay (never a second send).
 */
async function resolveReplay(
  db: D1Database,
  projectId: string,
  key: string,
  fingerprint: string,
): Promise<{ id: string; status: string } | null> {
  const existing = await findIdempotentEmail(db, projectId, key);
  if (!existing) return null;
  if (existing.fingerprint !== null && !fingerprintsEqual(existing.fingerprint, fingerprint)) {
    throw new AppError(
      "conflict",
      "This Idempotency-Key was already used with a different request",
    );
  }
  return { id: existing.id, status: existing.status };
}

emailsRoute.post(
  "/",
  requireScope("emails:send"),
  // After authentication AND authorization (key-specific policy), before body parsing, so
  // oversized or malformed floods are also bounded by the per-key request limit.
  async (c, next) => {
    await enforceRequestLimit(c.env.DB, c.env, c.get("auth"));
    await next();
  },
  validate("json", sendEmailRequestSchema),
  async (c) => {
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

    const rawKey = c.req.header("Idempotency-Key");
    if (rawKey !== undefined && !isValidIdempotencyKey(rawKey)) {
      // Never echo the supplied value.
      throw new AppError(
        "validation_error",
        "`Idempotency-Key` must be 1-255 visible ASCII characters without spaces",
      );
    }
    const idempotencyKey = rawKey ?? null;

    // Message policy. `sensitive` is an explicit consumer declaration (no content sniffing); a
    // sensitive message always has a bounded lifetime, other messages only when asked.
    const sensitive = input.sensitive === true;
    const expiresInSeconds =
      input.expiresInSeconds ?? (sensitive ? DEFAULT_SENSITIVE_EXPIRES_IN_SECONDS : undefined);
    const expiresAt =
      expiresInSeconds === undefined
        ? null
        : new Date(Date.now() + expiresInSeconds * 1000).toISOString();

    let requestFingerprint: string | null = null;
    if (idempotencyKey) {
      requestFingerprint = await fingerprintRequest(
        resolveFingerprintKey(c.env),
        projectId,
        canonicalizeRequest(input, from),
      );
      // Replays are answered from the stored record: nothing is re-rendered or re-queued.
      const replay = await resolveReplay(c.env.DB, projectId, idempotencyKey, requestFingerprint);
      if (replay) {
        c.header("Idempotent-Replayed", "true");
        return c.json(replay, 202);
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
      // `template.variables` are EXAMPLES for previews and must never reach a recipient: only what
      // the request supplies is rendered. Parts the request replaces are not rendered at all, so
      // the variables they use are not required.
      const parts = {
        subject: input.subject === undefined ? template.subject : "",
        html: input.html === undefined ? template.html : "",
        text: input.text === undefined ? template.text : "",
      };
      // Templates are checked when saved; this covers the ones stored before that rule.
      const unsupported = placeholderProblem(`${parts.subject}\n${parts.html}\n${parts.text}`);
      if (unsupported) {
        throw new AppError("validation_error", unsupported, [
          { path: ["template"], code: "unsupported_placeholder", message: unsupported },
        ]);
      }
      const rendered = renderTemplate(parts, input.variables);
      const missing = rendered.missingVariables;
      const empty = emptyVariableNames(parts, input.variables);
      if (missing.length > 0 || empty.length > 0) {
        // Names come from the stored template; no value (supplied or example) is ever echoed.
        throw new AppError(
          "validation_error",
          [
            ...(missing.length > 0 ? [`Missing template variables: ${missing.join(", ")}`] : []),
            ...(empty.length > 0 ? [`Empty template variables: ${empty.join(", ")}`] : []),
          ].join(". "),
          [
            ...missing.map((name) => ({
              path: ["variables", name],
              code: "missing_variable",
              message: "This variable is required by the template",
            })),
            ...empty.map((name) => ({
              path: ["variables", name],
              code: "empty_variable",
              message: "This variable is empty and the template uses it",
            })),
          ],
        );
      }
      subject = input.subject ?? rendered.subject;
      html = input.html ?? rendered.html;
      text = input.text ?? rendered.text;
    }

    const problem = subjectProblem(subject);
    if (problem) {
      throw new AppError("validation_error", problem, [
        { path: ["subject"], code: "invalid_subject", message: problem },
      ]);
    }

    const storedVariables = sensitive ? null : (input.variables ?? null);
    assertContentSize(subject, html, text, storedVariables);

    const requestId = c.get("requestId");
    // Newly accepted logical emails only: consumed in the acceptance transaction below, so a
    // replay (answered above) and a rolled-back concurrent duplicate never spend the allowance.
    const allowances = acceptanceAllowances(c.env, c.get("auth"));
    let accepted;
    try {
      // One D1 transaction: email + first lifecycle event + the durable intent to publish its job.
      accepted = await acceptEmail(
        c.env.DB,
        {
          projectId,
          idempotencyKey,
          requestFingerprint,
          requestId,
          from,
          to: input.to,
          cc: input.cc ?? [],
          bcc: input.bcc ?? [],
          replyTo: input.replyTo ?? null,
          subject,
          templateId,
          templateSlug,
          // Sensitive messages never persist variables (the repository enforces it as well).
          variables: storedVariables,
          html,
          text,
          sensitive,
          expiresAt,
        },
        allowances,
      );
    } catch (error) {
      // A concurrent request with the same key won the unique index (the whole batch rolled back).
      if (idempotencyKey && requestFingerprint) {
        const replay = await resolveReplay(c.env.DB, projectId, idempotencyKey, requestFingerprint);
        if (replay) {
          c.header("Idempotent-Replayed", "true");
          return c.json(replay, 202);
        }
      }
      // The allowance CHECK aborted the batch: nothing was accepted. Distinguish it from other
      // storage failures (which stay 5xx) by reading the counters.
      const exhausted = await findExhaustedAllowance(c.env.DB, allowances, new Date()).catch(
        () => null,
      );
      if (exhausted && !exhausted.ok) {
        throw rateLimitedError("allowance", exhausted.retryAfterSeconds);
      }
      throw error;
    }
    const { email } = accepted;

    // Best-effort immediate publication. If it fails or the Worker dies here, the outbox row stays
    // pending and the scheduled dispatcher publishes it; 202 means durably accepted, nothing more.
    await dispatchAccepted(c.env, accepted.dispatchId);

    // No recipients, subject or body in logs: IDs are enough to correlate with the stored record.
    console.log(
      JSON.stringify({
        level: "info",
        message: "Email accepted",
        requestId,
        projectId,
        emailId: email.id,
        provider: config.provider,
        sensitive,
      }),
    );

    return c.json({ id: email.id, status: email.status }, 202);
  },
);

/** Operational metadata only (no bodies, no variables, no idempotency key). */
emailsRoute.get(
  "/",
  requireScope("emails:read"),
  validate("query", emailListQuerySchema),
  async (c) => {
    const query = c.req.valid("query");
    const projectId = c.get("projectId");
    const { data, total } = await listEmails(c.env.DB, projectId, query);

    return c.json({
      data,
      pagination: buildPaginationMeta(query.page, query.pageSize, total),
    });
  },
);

emailsRoute.get("/:id", requireScope("emails:read"), async (c) => {
  const email = await getEmailById(c.env.DB, c.get("projectId"), c.req.param("id"));
  if (!email) throw new AppError("not_found", "Email not found");
  return c.json(email);
});

/** Narrow delivery status for send-only consumers: lifecycle and sanitized code, nothing else. */
emailsRoute.get("/:id/status", requireScope("emails:status"), async (c) => {
  const status = await getEmailStatusById(c.env.DB, c.get("projectId"), c.req.param("id"));
  if (!status) throw new AppError("not_found", "Email not found");
  return c.json(status);
});

/**
 * Stored content of a NON-sensitive message. Sensitive messages (and purged ones) answer 200 with
 * every content field null and an explicit `contentState`: the database never returns the values.
 */
emailsRoute.get("/:id/content", requireScope("emails:content"), async (c) => {
  const content = await getEmailContentById(c.env.DB, c.get("projectId"), c.req.param("id"));
  if (!content) throw new AppError("not_found", "Email not found");
  return c.json(content);
});

emailsRoute.get("/:id/events", requireScope("emails:read"), async (c) => {
  const email = await getEmailById(c.env.DB, c.get("projectId"), c.req.param("id"));
  if (!email) throw new AppError("not_found", "Email not found");

  const events = await listEmailEvents(c.env.DB, email.id);
  return c.json({ data: events });
});
