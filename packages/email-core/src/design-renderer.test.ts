import { templateDesignSchema, type DesignTheme } from "@andersseen/contracts";
import { describe, expect, it } from "vitest";
import { readableOn, renderDesign } from "./design-renderer";
import { renderTemplate } from "./template-renderer";

const render = (blocks: unknown[], theme: Partial<DesignTheme> = {}) =>
  renderDesign(templateDesignSchema.parse({ version: 1, theme, blocks }));
/** The content of the first cell that holds a block. */
const text = (source: string) => render([{ type: "text", text: source }]);

describe("renderDesign", () => {
  it("renders every block, in order, in HTML and in plain text", () => {
    const { html, text } = render([
      { type: "heading", text: "Welcome" },
      { type: "text", text: "Hello **{{name}}**.\n\n- One\n- Two" },
      { type: "button", label: "Open", url: "https://example.com/a?b=1&c=2" },
      { type: "divider" },
      { type: "spacer" },
      {
        type: "columns",
        left: { type: "image", url: "https://example.com/a.png", alt: "A cat" },
        right: { type: "text", text: "On the right" },
      },
    ]);
    expect(text).toBe(
      "Welcome\n\nHello {{name}}.\n\n- One\n- Two\n\nOpen: https://example.com/a?b=1&c=2\n\n---\n\nA cat\n\nOn the right",
    );
    expect(html).toMatchSnapshot();
  });

  it("leaves variables for the send, which escapes their values", () => {
    const design = render([
      { type: "text", text: "Hi {{ name }}, **{{plan}}**" },
      { type: "button", label: "{{label}}", url: "{{url}}" },
    ]);
    const sent = renderTemplate(
      { subject: "s", ...design },
      { name: "**<b>Ana</b>**", plan: "Pro", label: "Go", url: "https://example.com/?a=1&b=2" },
    );
    expect(sent.missingVariables).toEqual([]);
    expect(sent.html).toContain("Hi **&lt;b&gt;Ana&lt;/b&gt;**, <strong>Pro</strong>");
    expect(sent.html).toContain('href="https://example.com/?a=1&amp;b=2"');
    expect(sent.text).toBe("Hi **<b>Ana</b>**, Pro\n\nGo: https://example.com/?a=1&b=2");
  });

  it.each([
    ["**a** and *b*", "<strong>a</strong> and <em>b</em>", "a and b"],
    ["**a *b* c**", "<strong>a <em>b</em> c</strong>", "a b c"],
    ["2 * 3 * 4 and 5*6", "2 * 3 * 4 and 5*6", "2 * 3 * 4 and 5*6"],
    ["snake_case_name", "snake_case_name", "snake_case_name"],
    ["one\ntwo", "one<br>two", "one\ntwo"],
    ["<script>x</script>", "&lt;script&gt;x&lt;/script&gt;", "<script>x</script>"],
  ])("text %j", (source, html, plain) => {
    expect(text(source).html).toContain(`>${html}</p>`);
    expect(text(source).text).toBe(plain);
  });

  it("only makes links out of safe addresses", () => {
    const link = text("[**here**](https://example.com/{{ id }})");
    expect(link.html).toMatch(/<a href="https:\/\/example.com\/\{\{ id \}\}"[^>]*><strong>here/);
    expect(link.text).toBe("here (https://example.com/{{ id }})");
    const unsafe = text("[here](javascript:alert)");
    expect(unsafe.html).not.toContain("<a ");
    expect(unsafe.text).toBe("[here](javascript:alert)");
  });

  it("keeps images inside their place", () => {
    const image = { type: "image", url: "https://example.com/a.png", alt: 'A "cat"', width: 600 };
    expect(render([image]).html).toContain('alt="A &quot;cat&quot;" width="536"');
    expect(render([{ type: "columns", left: image, right: image }]).html).toContain('width="256"');
  });

  it("writes on a button in the colour that reads better", () => {
    expect(readableOn("#ffffff")).toBe("#000000");
    expect(readableOn("#c2410c")).toBe("#ffffff");
    expect(readableOn("#facc15")).toBe("#000000");
    const button = { type: "button", label: "Go", url: "https://example.com" };
    expect(render([button], { primary: "#facc15" }).html).toContain("color:#000000");
    expect(render([{ ...button, color: "#000080" }]).html).toContain('bgcolor="#000080"');
  });

  it("stays fast on hostile text", () => {
    const started = Date.now();
    for (const piece of ["**a", "*a", "[a", "[a](", "[a]({{", "- ", "** ", "a* "]) {
      text(`x${piece.repeat(Math.floor(19_000 / piece.length)).replaceAll("{{", "{ ")}`);
    }
    expect(Date.now() - started).toBeLessThan(2_000);
  });
});
