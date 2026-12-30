import { z } from "zod";
import { slugSchema, templateVariablesSchema } from "./shared";

export const templateSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  name: z.string(),
  slug: slugSchema,
  subject: z.string(),
  html: z.string(),
  text: z.string(),
  variables: templateVariablesSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type Template = z.infer<typeof templateSchema>;

export const templateListResponseSchema = z.object({
  data: z.array(templateSchema),
});

export type TemplateListResponse = z.infer<typeof templateListResponseSchema>;

/** Every run of two or more braces and what follows it, up to its closing pair. */
const PLACEHOLDER_PATTERN = /\{{2,}[^{}]*(?:\}\})?/g;
const SUPPORTED_PLACEHOLDER = /^\{\{\s*[a-zA-Z0-9_]+\s*\}\}$/;

/**
 * Placeholders in a template's own text that rendering would leave as they are, such as
 * `{{first-name}}`, `{{user.name}}`, `{{#if a}}` or `{{{name}}}`. Each is shortened, because it is
 * quoted in error messages. Single braces and a bare `}}` are ordinary text (CSS has them). Only for
 * template sources: a value may contain anything.
 */
export function unsupportedPlaceholders(source: string): string[] {
  const found = (source.match(PLACEHOLDER_PATTERN) ?? []).filter(
    (placeholder) => !SUPPORTED_PLACEHOLDER.test(placeholder),
  );
  return [
    ...new Set(found.map((text) => (text.length > 40 ? `${text.slice(0, 40)}…` : text.trim()))),
  ];
}

/** Says which placeholders cannot be filled and what to write instead, or `null` when all can. */
export function placeholderProblem(source: string): string | null {
  const unsupported = unsupportedPlaceholders(source);
  if (unsupported.length === 0) return null;
  return `Unsupported placeholder: ${unsupported.join(", ")}. Use {{name}}, with only letters, numbers and _ in the name`;
}

/** A part of a template: rejects placeholders that would reach the recipient unfilled. */
const templatePartSchema = (schema: z.ZodString) =>
  schema.superRefine((source, ctx) => {
    const message = placeholderProblem(source);
    if (message) ctx.addIssue({ code: "custom", message });
  });

export const createTemplateInputSchema = z.object({
  name: z.string().trim().min(1).max(200),
  slug: slugSchema,
  subject: templatePartSchema(z.string().trim().min(1).max(998)),
  html: templatePartSchema(z.string().min(1).max(500_000)),
  text: templatePartSchema(z.string().min(1).max(500_000)),
  variables: templateVariablesSchema.default({}),
});

export type CreateTemplateInput = z.infer<typeof createTemplateInputSchema>;

export const updateTemplateInputSchema = createTemplateInputSchema.omit({ slug: true }).partial();

export type UpdateTemplateInput = z.infer<typeof updateTemplateInputSchema>;

export const previewTemplateInputSchema = z.object({
  variables: templateVariablesSchema.default({}),
});

export type PreviewTemplateInput = z.infer<typeof previewTemplateInputSchema>;

export const previewTemplateResponseSchema = z.object({
  subject: z.string(),
  html: z.string(),
  text: z.string(),
  missingVariables: z.array(z.string()),
});

export type PreviewTemplateResponse = z.infer<typeof previewTemplateResponseSchema>;
