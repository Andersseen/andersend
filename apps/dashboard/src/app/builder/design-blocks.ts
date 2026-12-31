import {
  contentBlockSchema,
  slugSchema,
  type ContentBlock,
  type DesignBlock,
  type DesignTheme,
  type TemplateDesign,
} from "@andersseen/contracts";

export type BlockType = DesignBlock["type"];
export type ContentType = ContentBlock["type"];

/** A block while it is being edited. The key only exists here: it keeps its place on the page. */
export interface EditableBlock {
  key: string;
  block: DesignBlock;
}
export interface EditableDesign {
  theme: DesignTheme;
  blocks: EditableBlock[];
}

export const BLOCK_NAMES: Record<BlockType, string> = {
  heading: "Heading",
  text: "Text",
  button: "Button",
  image: "Image",
  divider: "Line",
  spacer: "Space",
  columns: "Two columns",
};
export const CONTENT_TYPES = ["heading", "text", "button", "image", "divider", "spacer"] as const;
export const BLOCK_TYPES: readonly BlockType[] = [...CONTENT_TYPES, "columns"];

let lastKey = 0;
export const editable = (block: DesignBlock): EditableBlock => ({ key: `b${++lastKey}`, block });

export const toEditable = ({ theme, blocks }: TemplateDesign): EditableDesign => ({
  theme,
  blocks: blocks.map(editable),
});
export const toDesign = ({ theme, blocks }: EditableDesign): TemplateDesign => ({
  version: 1,
  theme,
  blocks: blocks.map(({ block }) => block),
});

function newContent(type: ContentType, words = ""): ContentBlock {
  switch (type) {
    case "heading":
      return { type, text: words, level: 2, align: "left" };
    case "text":
      return { type, text: words, align: "left" };
    case "button":
      return { type, label: words, url: "", align: "left" };
    case "image":
      return { type, url: "", alt: words, width: 600, align: "center" };
    case "divider":
      return { type, thickness: 1 };
    case "spacer":
      return { type, height: 24 };
  }
}

export const newBlock = (type: BlockType): DesignBlock =>
  type === "columns"
    ? { type, left: newContent("text"), right: newContent("text") }
    : newContent(type);

/** The words of a block, whatever the field they are in. */
function wordsOf(block: ContentBlock): string {
  if ("text" in block) return block.text;
  if ("label" in block) return block.label;
  return "alt" in block ? block.alt : "";
}

/** Another kind of block with the same words. */
export const changeType = (block: ContentBlock, type: ContentType): ContentBlock =>
  newContent(type, wordsOf(block));

/** What tells a closed block from the others. */
export function summaryOf(block: DesignBlock): string {
  if (block.type === "columns") {
    return [block.left, block.right].map(summaryOf).filter(Boolean).join(" · ");
  }
  if (block.type === "spacer") return `${block.height} px`;
  return wordsOf(block)
    .replace(/\[([^[\]\n]+)\]\([^\s()]*\)|\*+|^- /gm, "$1")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
}

/** A copy of the list with a change in it. */
export function spliced<T>(items: readonly T[], at: number, remove: number, ...add: T[]): T[] {
  const next = [...items];
  next.splice(at, remove, ...add);
  return next;
}

export const move = <T>(items: readonly T[], from: number, to: number): T[] =>
  spliced(spliced(items, from, 1), to, 0, items[from]!);

/** The problem of each field, by its name. */
export function contentProblems(block: ContentBlock): Record<string, string> {
  const result = contentBlockSchema.safeParse(block);
  if (result.success) return {};
  const problems: Record<string, string> = {};
  for (const { path, message } of result.error.issues) problems[String(path[0])] ??= message;
  return problems;
}

export const hasProblems = (block: DesignBlock): boolean =>
  (block.type === "columns" ? [block.left, block.right] : [block]).some(
    (content) => Object.keys(contentProblems(content)).length > 0,
  );

export const starterDesign = (): TemplateDesign => ({
  version: 1,
  theme: { primary: "#c2410c", background: "#f5f5f4", font: "sans" },
  blocks: [
    { type: "heading", text: "Your heading", level: 1, align: "left" },
    { type: "text", text: "Hi {{name}},\n\nWrite your message here.", align: "left" },
  ],
});

/** A valid slug from a name, or nothing when the name has no letter or number to use. */
export function slugFrom(name: string): string {
  const slug = name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slugSchema.safeParse(slug).success ? slug : "";
}

export type Mark = "bold" | "italic" | "link" | "list";

/** Puts a mark around the selection, or before each of its lines, and says what to select next. */
export function applyMark(
  source: string,
  start: number,
  end: number,
  mark: Mark,
): { text: string; start: number; end: number } {
  if (mark === "list") {
    const from = source.lastIndexOf("\n", start - 1) + 1;
    const lines = source.slice(from, end).split("\n");
    const listed = lines.map((line) => (line.startsWith("- ") ? line : `- ${line}`)).join("\n");
    const caret = from + listed.length;
    return { text: source.slice(0, from) + listed + source.slice(end), start: caret, end: caret };
  }
  const chosen = source.slice(start, end);
  // Marks do not work with a space inside their edges.
  const words = chosen.trim() || (mark === "link" ? "link text" : "text");
  const lead = chosen.trim() ? chosen.slice(0, chosen.indexOf(words)) : "";
  const tail = chosen.trim() ? chosen.slice(lead.length + words.length) : chosen;
  const [open, close] = { bold: ["**", "**"], italic: ["*", "*"], link: ["[", "](https://)"] }[
    mark
  ] as [string, string];
  const at = start + lead.length;
  const text = source.slice(0, at) + open + words + close + tail + source.slice(end);
  if (mark === "link" && chosen.trim()) {
    const address = at + open.length + words.length + "](https://".length;
    return { text, start: address, end: address };
  }
  return { text, start: at + open.length, end: at + open.length + words.length };
}
