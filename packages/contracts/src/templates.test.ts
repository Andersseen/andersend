import { describe, expect, it } from "vitest";
import { isEmailLink, templateDesignSchema } from "./template-design";
import { createTemplateInputSchema, updateTemplateInputSchema } from "./templates";

describe("template input", () => {
  const valid = { name: "n", slug: "s", subject: "{{a}}", html: "<p>{{a}}</p>", text: "{{a}}" };

  it("names the part with the unsupported placeholder, on create and update", () => {
    const create = createTemplateInputSchema.safeParse({ ...valid, html: "{{a-b}}" });
    expect(create.error?.issues.map((issue) => issue.path)).toEqual([["html"]]);
    const update = updateTemplateInputSchema.safeParse({ text: "{{a.b}}" });
    expect(update.error?.issues.map((issue) => issue.path)).toEqual([["text"]]);
    expect(createTemplateInputSchema.safeParse(valid).success).toBe(true);
    expect(updateTemplateInputSchema.parse({ name: "only the name" })).toEqual({
      name: "only the name",
    });
  });

  it("takes a design or both bodies, never a mix", () => {
    const { html, text, ...rest } = valid;
    const design = { version: 1, theme: {}, blocks: [{ type: "text", text: "Hi {{a}}" }] };
    const paths = (input: unknown) =>
      createTemplateInputSchema.safeParse(input).error?.issues.map((issue) => issue.path.join("."));
    expect(paths({ ...rest, design })).toBeUndefined();
    expect(paths({ ...rest, design, html })).toEqual(["design"]);
    expect(paths(rest)).toEqual(["html", "text"]);
    expect(paths({ ...rest, text })).toEqual(["html"]);

    expect(updateTemplateInputSchema.safeParse({ design, text }).success).toBe(false);
    expect(updateTemplateInputSchema.safeParse({ design: null, html, text }).success).toBe(true);
  });
});

describe("template design", () => {
  const design = (...blocks: unknown[]) =>
    templateDesignSchema.safeParse({ version: 1, theme: {}, blocks });
  const words = { type: "text", text: "Hello" };

  it("fills in what a block leaves out", () => {
    expect(design({ type: "heading", text: "Hi" }).data).toEqual({
      version: 1,
      theme: { primary: "#c2410c", background: "#f5f5f4", font: "sans" },
      blocks: [{ type: "heading", text: "Hi", level: 1, align: "left" }],
    });
  });

  it.each([
    ["https://example.com/a?b=1&c=2", true],
    ["https://example.com/{{id}}/x", true],
    ["{{ url }}?from=email", true],
    ["mailto:me@example.com", true],
    ["tel:+34 600 000 000", true],
    ["javascript:alert(1)", false],
    ["data:text/html,x", false],
    ["example.com", false],
    ["https://example.com/a b", false],
    ['https://example.com/"onclick="x', false],
    ["java{{a}}script:x", false],
    ["", false],
  ])("link %j: %s", (url, accepted) => {
    expect(isEmailLink(url)).toBe(accepted);
    expect(design({ type: "button", label: "Go", url }).success).toBe(accepted);
  });

  it("rejects what an email could not show or send", () => {
    const bad: [unknown[], string][] = [
      [[], "Add at least one block"],
      [[{ type: "spacer" }], "Add some text"],
      [[{ type: "image", url: "https://example.com/a.png" }], "Add some text"],
      [[words, { type: "image", url: "mailto:a@example.com" }], "published image"],
      [[{ type: "text", text: "{{first-name}}" }], "Unsupported placeholder"],
      [[{ type: "heading", text: " " }], "Write the heading"],
      [Array(101).fill(words), "100"],
      [Array(51).fill({ type: "columns", left: words, right: words }), "Use up to 100 blocks"],
      [
        [{ type: "columns", left: { type: "columns", left: words, right: words }, right: words }],
        "",
      ],
    ];
    for (const [blocks, message] of bad) {
      const { error } = design(...blocks);
      expect(error?.issues[0]?.message, message).toContain(message);
    }
  });
});
