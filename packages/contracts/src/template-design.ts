import { z } from "zod";
import { placeholderProblem } from "./placeholders";

/** Blocks per template, counting the ones inside columns. */
export const MAX_DESIGN_BLOCKS = 100;
export const DESIGN_WIDTH = 600;

const WEB_ADDRESS = /^(?:https?:\/\/[^\s"'<>]+|mailto:[^\s"'<>]+|tel:[+\d][\d\s().-]*)$/i;
const VARIABLE_ADDRESS = /^\{\{\s*[a-zA-Z0-9_]+\s*\}\}[^\s"'<>]*$/;
const PLACEHOLDER = /\{\{\s*[a-zA-Z0-9_]+\s*\}\}/g;

/** Whether a link can go in an email: a web, mail or phone address, or one that a variable starts. */
export function isEmailLink(url: string): boolean {
  return VARIABLE_ADDRESS.test(url) || WEB_ADDRESS.test(url.replace(PLACEHOLDER, "x"));
}

const words = (max: number) =>
  z
    .string()
    .max(max)
    .superRefine((source, ctx) => {
      const message = placeholderProblem(source);
      if (message) ctx.addIssue({ code: "custom", message });
    });
const required = (max: number, message: string) =>
  words(max).refine((text) => text.trim() !== "", { message });
const link = words(2_000).refine(isEmailLink, {
  message: "Use a full address, such as https://example.com",
});
const imageAddress = words(2_000).refine(
  (url) => isEmailLink(url) && !/^(?:mailto|tel):/i.test(url),
  { message: "Use the full address of a published image, such as https://example.com/a.png" },
);
const color = z.string().regex(/^#[0-9a-f]{6}$/i, "Use a colour such as #1a2b3c");
const align = z.enum(["left", "center", "right"]).default("left");

export const contentBlockSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("heading"),
    text: required(500, "Write the heading"),
    level: z.union([z.literal(1), z.literal(2), z.literal(3)]).default(1),
    align,
  }),
  z.object({
    type: z.literal("text"),
    /** `**bold**`, `*italic*`, `[text](https://…)`, lines that start with `- ` and blank lines. */
    text: required(20_000, "Write the text"),
    align,
  }),
  z.object({
    type: z.literal("button"),
    label: required(200, "Write what the button says"),
    url: link,
    /** The theme's main colour when it is missing. */
    color: color.optional(),
    align,
  }),
  z.object({
    type: z.literal("image"),
    url: imageAddress,
    /** Empty for an image that only decorates. */
    alt: words(500).default(""),
    width: z.number().int().min(16).max(DESIGN_WIDTH).default(DESIGN_WIDTH),
    align,
  }),
  z.object({ type: z.literal("divider"), thickness: z.number().int().min(1).max(8).default(1) }),
  z.object({ type: z.literal("spacer"), height: z.number().int().min(4).max(120).default(24) }),
]);

export const designBlockSchema = z.union([
  contentBlockSchema,
  z.object({ type: z.literal("columns"), left: contentBlockSchema, right: contentBlockSchema }),
]);

export const designThemeSchema = z.object({
  primary: color.default("#c2410c"),
  background: color.default("#f5f5f4"),
  font: z.enum(["sans", "serif", "mono"]).default("sans"),
});

const hasWords = (block: ContentBlock) =>
  block.type === "image"
    ? block.alt.trim() !== ""
    : block.type !== "divider" && block.type !== "spacer";

/** An email made of blocks. The API generates the template's `html` and `text` from it. */
export const templateDesignSchema = z
  .object({
    version: z.literal(1),
    theme: designThemeSchema,
    blocks: z.array(designBlockSchema).min(1, "Add at least one block").max(MAX_DESIGN_BLOCKS),
  })
  .refine(
    ({ blocks }) =>
      blocks.reduce((total, block) => total + (block.type === "columns" ? 2 : 1), 0) <=
      MAX_DESIGN_BLOCKS,
    { path: ["blocks"], message: `Use up to ${MAX_DESIGN_BLOCKS} blocks` },
  )
  // The plain-text body comes from the words, and an email needs one.
  .refine(
    ({ blocks }) =>
      blocks.some((block) =>
        (block.type === "columns" ? [block.left, block.right] : [block]).some(hasWords),
      ),
    { path: ["blocks"], message: "Add some text, or describe the image" },
  );

export type ContentBlock = z.infer<typeof contentBlockSchema>;
export type DesignBlock = z.infer<typeof designBlockSchema>;
export type DesignTheme = z.infer<typeof designThemeSchema>;
export type TemplateDesign = z.infer<typeof templateDesignSchema>;
