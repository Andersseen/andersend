import { contentBlockSchema, templateDesignSchema } from "@andersseen/contracts";
import { describe, expect, it } from "vitest";
import {
  applyMark,
  changeType,
  contentProblems,
  move,
  slugFrom,
  starterDesign,
  summaryOf,
  toDesign,
  toEditable,
} from "./design-blocks";

describe("editing a design", () => {
  it("starts with one that can be saved, and gives back what it was given", () => {
    const design = templateDesignSchema.parse(starterDesign());
    expect(design).toEqual(starterDesign());
    expect(toDesign(toEditable(design))).toEqual(design);
  });

  it("moves an item to a place", () => {
    expect(move(["a", "b", "c"], 0, 2)).toEqual(["b", "c", "a"]);
    expect(move(["a", "b", "c"], 2, 1)).toEqual(["a", "c", "b"]);
  });

  it("keeps the words when the kind of a block changes", () => {
    const text = { type: "text", text: "Hello", align: "left" } as const;
    expect(changeType(text, "button")).toMatchObject({ type: "button", label: "Hello" });
    expect(changeType(text, "divider")).toEqual({ type: "divider", thickness: 1 });
  });

  it("names the field that has a problem", () => {
    const button = contentBlockSchema.parse({ type: "button", label: "Go", url: "https://a.test" });
    expect(contentProblems(button)).toEqual({});
    expect(contentProblems({ ...button, url: "javascript:alert(1)" } as typeof button)).toEqual({
      url: expect.stringContaining("full address"),
    });
  });

  it("sums up a block in one line, without its marks", () => {
    const text = "**One**\n\n- [two](https://a.test)";
    expect(summaryOf({ type: "text", text, align: "left" })).toBe("One two");
  });

  it("makes a valid slug from a name", () => {
    expect(slugFrom("  Confirmación de reserva! ")).toBe("confirmacion-de-reserva");
    expect(slugFrom("¡!")).toBe("");
  });
});

describe("text marks", () => {
  const mark = (source: string, chosen: string, kind: Parameters<typeof applyMark>[3]) => {
    const start = source.indexOf(chosen);
    const result = applyMark(source, start, start + chosen.length, kind);
    return [result.text, result.text.slice(result.start, result.end)];
  };

  it("goes around the words, never around the spaces next to them", () => {
    expect(mark("one two three", " two ", "bold")).toEqual(["one **two** three", "two"]);
    expect(mark("one two", "two", "italic")).toEqual(["one *two*", "two"]);
  });

  it("writes something to replace when nothing is selected", () => {
    expect(applyMark("a ", 2, 2, "bold")).toEqual({ text: "a **text**", start: 4, end: 8 });
  });

  it("leaves the cursor where the address goes", () => {
    const { text, start, end } = applyMark("read this", 5, 9, "link");
    expect(text).toBe("read [this](https://)");
    expect([start, end]).toEqual([20, 20]);
  });

  it("makes a list of the selected lines, once", () => {
    expect(applyMark("a\nb\nc", 0, 3, "list").text).toBe("- a\n- b\nc");
    expect(applyMark("- a", 0, 3, "list").text).toBe("- a");
  });
});
