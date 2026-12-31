import {
  createTemplateInputSchema,
  previewTemplateInputSchema,
  updateTemplateInputSchema,
} from "@andersseen/contracts";
import {
  createTemplate,
  deleteTemplate,
  getTemplateById,
  listTemplates,
  updateTemplate,
} from "@andersseen/database";
import { renderDesign, renderTemplate } from "@andersseen/email-core";
import { Hono } from "hono";
import { assertContentSize } from "../lib/content-size";
import { AppError } from "../lib/errors";
import { validate } from "../lib/validation";
import { requireScope } from "../middleware/authorize";
import type { AppEnv } from "../types";

export const templatesRoute = new Hono<AppEnv>();

templatesRoute.get("/", requireScope("templates:read"), async (c) => {
  const templates = await listTemplates(c.env.DB, c.get("projectId"));
  return c.json({ data: templates });
});

templatesRoute.post(
  "/",
  requireScope("templates:write"),
  validate("json", createTemplateInputSchema),
  async (c) => {
    const input = c.req.valid("json");
    const { html, text } = input.design
      ? renderDesign(input.design)
      : { html: input.html ?? "", text: input.text ?? "" };
    assertContentSize(input.subject, html, text, input.variables, input.design ?? null);
    const template = await createTemplate(c.env.DB, c.get("projectId"), { ...input, html, text });
    if (!template) throw new AppError("conflict", "A template with this slug already exists");
    return c.json(template, 201);
  },
);

templatesRoute.get("/:id", requireScope("templates:read"), async (c) => {
  const template = await getTemplateById(c.env.DB, c.get("projectId"), c.req.param("id"));
  if (!template) throw new AppError("not_found", "Template not found");
  return c.json(template);
});

templatesRoute.put(
  "/:id",
  requireScope("templates:write"),
  validate("json", updateTemplateInputSchema),
  async (c) => {
    const input = c.req.valid("json");
    const existing = await getTemplateById(c.env.DB, c.get("projectId"), c.req.param("id"));
    if (!existing) throw new AppError("not_found", "Template not found");
    const editsBodies = input.html !== undefined || input.text !== undefined;
    if (existing.design && editsBodies && input.design === undefined) {
      throw new AppError(
        "conflict",
        "This template is made of blocks. Send its design, or design: null to turn it into HTML",
      );
    }
    const changes = input.design ? { ...input, ...renderDesign(input.design) } : input;
    const next = { ...existing, ...changes };
    assertContentSize(next.subject, next.html, next.text, next.variables, next.design ?? null);
    const template = await updateTemplate(c.env.DB, c.get("projectId"), c.req.param("id"), changes);
    if (!template) throw new AppError("not_found", "Template not found");
    return c.json(template);
  },
);

templatesRoute.delete("/:id", requireScope("templates:write"), async (c) => {
  const result = await deleteTemplate(c.env.DB, c.get("projectId"), c.req.param("id"));
  if (result === "not_found") throw new AppError("not_found", "Template not found");
  if (result === "in_use") {
    throw new AppError("conflict", "This template was used by stored emails and cannot be deleted");
  }
  return c.body(null, 204);
});

templatesRoute.post(
  "/:id/preview",
  requireScope("templates:read"),
  validate("json", previewTemplateInputSchema),
  async (c) => {
    const template = await getTemplateById(c.env.DB, c.get("projectId"), c.req.param("id"));
    if (!template) throw new AppError("not_found", "Template not found");

    const { variables } = c.req.valid("json");
    const rendered = renderTemplate(template, { ...template.variables, ...variables });
    return c.json(rendered);
  },
);
