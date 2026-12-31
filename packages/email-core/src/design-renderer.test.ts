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

  // Text that is read more than once takes far longer than this, every time. The fastest of three runs
  // counts, so a pause of a busy machine during one of them is not taken for a slow renderer.
  it.each([
    ["**a", "**a ".repeat(4_900)],
    ["*a", "*a".repeat(9_900)],
    ["[a", "[a".repeat(9_900)],
    ["[", "[".repeat(19_900)],
    ["[a](", "[a](".repeat(4_900)],
    ["a link of variables that never ends", `[a](${"{{x}}".repeat(3_900)}`],
    ["a variable that never ends", `[a](${"{ ".repeat(9_900)}`],
    ["- ", "- ".repeat(9_900)],
    ["a* ", "a* ".repeat(6_600)],
  ])("reads hostile text once: %s", (_name, hostile) => {
    text("warm-up **a** [a](https://a.test)");
    const runs = [1, 2, 3].map(() => {
      const started = performance.now();
      text(`x${hostile}`);
      return performance.now() - started;
    });
    expect(Math.min(...runs)).toBeLessThan(100);
  });

  it("reads bold that opens twice, and never joins two of them", () => {
    expect(text("a ** b **c** d").html).toContain("a ** b <strong>c</strong> d");
    expect(text("**one** and **two**").html).toContain(
      "<strong>one</strong> and <strong>two</strong>",
    );
    expect(text("**bold *and italic***").html).toContain("<strong>bold");
  });
});
