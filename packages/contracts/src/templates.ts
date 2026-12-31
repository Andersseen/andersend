import { z } from "zod";
import { placeholderProblem } from "./placeholders";
import { slugSchema, templateVariablesSchema } from "./shared";
import { templateDesignSchema } from "./template-design";

export const templateSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  name: z.string(),
  slug: slugSchema,
  subject: z.string(),
  html: z.string(),
  text: z.string(),
  variables: templateVariablesSchema,
  /** The blocks `html` and `text` come from; `null` when they were written by hand. */
  design: templateDesignSchema.nullable().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type Template = z.infer<typeof templateSchema>;

export const templateListResponseSchema = z.object({
  data: z.array(templateSchema),
});

export type TemplateListResponse = z.infer<typeof templateListResponseSchema>;

/** A part of a template: rejects placeholders that would reach the recipient unfilled. */
const templatePartSchema = (schema: z.ZodString) =>
  schema.superRefine((source, ctx) => {
    const message = placeholderProblem(source);
    if (message) ctx.addIssue({ code: "custom", message });
  });

const templateInputSchema = z.object({
  name: z.string().trim().min(1).max(200),
  slug: slugSchema,
  subject: templatePartSchema(z.string().trim().min(1).max(998)),
  html: templatePartSchema(z.string().min(1).max(500_000)).optional(),
  text: templatePartSchema(z.string().min(1).max(500_000)).optional(),
  variables: templateVariablesSchema.default({}),
  design: templateDesignSchema.optional(),
});

const GENERATED = "The design generates html and text: send one or the other";
const generatesBodies = (input: { design?: unknown; html?: string; text?: string }) =>
  !input.design || (input.html === undefined && input.text === undefined);

/** Either `design`, or both `html` and `text`. */
export const createTemplateInputSchema = templateInputSchema
  .refine(generatesBodies, { path: ["design"], message: GENERATED })
  .superRefine((input, ctx) => {
    if (input.design) return;
    for (const part of ["html", "text"] as const) {
      if (input[part] === undefined) {
        ctx.addIssue({ code: "custom", path: [part], message: "Required without a design" });
      }
    }
  });

export type CreateTemplateInput = z.infer<typeof createTemplateInputSchema>;

/** `design: null` turns a template made of blocks into an HTML one, keeping its current content. */
export const updateTemplateInputSchema = templateInputSchema
  .omit({ slug: true })
  // Without the default: leaving `variables` out must not erase the stored ones.
  .extend({ design: templateDesignSchema.nullable(), variables: templateVariablesSchema })
  .partial()
  .refine(generatesBodies, { path: ["design"], message: GENERATED });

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
