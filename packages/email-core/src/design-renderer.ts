import {
  DESIGN_WIDTH,
  isEmailLink,
  type ContentBlock,
  type DesignBlock,
  type DesignTheme,
  type TemplateDesign,
} from "@andersseen/contracts";
import { escapeHtml } from "./template-renderer";

/*
 * Tables and inline styles on purpose: classic Outlook for Windows ignores most of what a web page
 * would use. The one style sheet only stacks the columns on a phone; without it they stay side by side.
 * Placeholders such as {{name}} pass through untouched and are filled in when an email is sent.
 */

const PADDING = 32;
const INNER_WIDTH = DESIGN_WIDTH - PADDING * 2;
const COLUMN_GAP = 24;
const COLUMN_WIDTH = (INNER_WIDTH - COLUMN_GAP) / 2;
const INK = "#1c1917";
const LINE = "#d6d3d1";

const FONTS: Record<DesignTheme["font"], string> = {
  sans: "Arial,Helvetica,sans-serif",
  serif: "Georgia,'Times New Roman',serif",
  mono: "'Courier New',Courier,monospace",
};
const HEADING_SIZE = { 1: [28, 36], 2: [22, 30], 3: [18, 26] } as const;
const TABLE = 'role="presentation" cellpadding="0" cellspacing="0" border="0"';

/** Black or white, whichever reads better on the colour (WCAG relative luminance). */
export function readableOn(color: string): "#000000" | "#ffffff" {
  const [r, g, b] = [1, 3, 5].map((at) => {
    const channel = parseInt(color.slice(at, at + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return (luminance + 0.05) / 0.05 > 1.05 / (luminance + 0.05) ? "#000000" : "#ffffff";
}

/*
 * Links, bold and italic. No part can match the same text in two ways, and none runs past the next
 * mark of its kind: otherwise a long text full of marks that never close would take seconds to read.
 */
const MARKS =
  /\[([^[\]\n]+)\]\(((?:\{\{\s*\w+\s*\}\}|(?!\{\{\s*\w+\s*\}\})[^\s()])+)\)|\*\*(?=\S)((?:[^*\n]|\*(?!\*))+)(?<=\S)\*\*|\*(?=[^\s*])([^*\n]*[^\s*])\*/g;

/** Applies the marks of a text block. `write` receives plain text; anything that is not a mark is text. */
function inline(
  source: string,
  write: {
    text(value: string): string;
    link(label: string, url: string): string;
    bold(content: string): string;
    italic(content: string): string;
  },
): string {
  let out = "";
  let at = 0;
  for (const match of source.matchAll(MARKS)) {
    const [whole, label, url, bold, italic] = match;
    out += write.text(source.slice(at, match.index));
    if (label !== undefined && url !== undefined) {
      out += isEmailLink(url) ? write.link(inline(label, write), url) : write.text(whole);
    } else if (bold !== undefined) out += write.bold(inline(bold, write));
    else if (italic !== undefined) out += write.italic(inline(italic, write));
    at = match.index + whole.length;
  }
  return out + write.text(source.slice(at));
}

type TextPart = { kind: "paragraph" | "list"; lines: string[] };

/** Paragraphs and bulleted lists. */
function textParts(source: string): TextPart[] {
  const parts: TextPart[] = [];
  let current: TextPart | undefined;
  for (const line of source.replace(/\r\n?/g, "\n").split("\n")) {
    if (!line.trim()) {
      current = undefined;
      continue;
    }
    const item = /^\s*- +(.*)$/.exec(line)?.[1];
    const kind = item === undefined ? "paragraph" : "list";
    if (current?.kind !== kind) parts.push((current = { kind, lines: [] }));
    current.lines.push((item ?? line).trim());
  }
  return parts;
}

const attribute = (value: string) => escapeHtml(value);

function blockHtml(block: ContentBlock, theme: DesignTheme, width: number): string {
  const font = FONTS[theme.font];
  const base = `margin:0;font-family:${font};color:${INK};`;
  switch (block.type) {
    case "heading": {
      const [size, line] = HEADING_SIZE[block.level];
      return `<h${block.level} style="${base}font-size:${size}px;line-height:${line}px;font-weight:bold;text-align:${block.align};">${escapeHtml(block.text)}</h${block.level}>`;
    }
    case "text": {
      const write = {
        text: escapeHtml,
        link: (label: string, url: string) =>
          `<a href="${attribute(url)}" style="color:${INK};text-decoration:underline;">${label}</a>`,
        bold: (content: string) => `<strong>${content}</strong>`,
        italic: (content: string) => `<em>${content}</em>`,
      };
      const style = `${base}font-size:16px;line-height:24px;text-align:${block.align};`;
      const parts = textParts(block.text);
      return parts
        .map(({ kind, lines }, index) => {
          const gap = index < parts.length - 1 ? 16 : 0;
          const content = lines.map((line) => inline(line, write));
          return kind === "list"
            ? `<ul style="${style}margin:0 0 ${gap}px;padding:0 0 0 24px;">${content.map((item) => `<li style="margin:0 0 4px;">${item}</li>`).join("")}</ul>`
            : `<p style="${style}margin:0 0 ${gap}px;">${content.join("<br>")}</p>`;
        })
        .join("");
    }
    case "button": {
      const color = block.color ?? theme.primary;
      return `<table ${TABLE} align="${block.align}"${block.align === "center" ? ' style="margin:0 auto;"' : ""}><tr><td bgcolor="${color}" style="background-color:${color};border-radius:6px;"><a href="${attribute(block.url)}" style="display:inline-block;padding:12px 24px;font-family:${font};font-size:16px;line-height:20px;font-weight:bold;color:${readableOn(color)};text-decoration:none;">${escapeHtml(block.label)}</a></td></tr></table>`;
    }
    case "image": {
      const shown = Math.min(block.width, width);
      const margin = { left: "0", center: "0 auto", right: "0 0 0 auto" }[block.align];
      return `<img src="${attribute(block.url)}" alt="${attribute(block.alt)}" width="${shown}" style="display:block;width:100%;max-width:${shown}px;height:auto;border:0;margin:${margin};">`;
    }
    case "divider":
      return `<table ${TABLE} width="100%"><tr><td style="border-top:${block.thickness}px solid ${LINE};font-size:0;line-height:0;">&nbsp;</td></tr></table>`;
    case "spacer":
      return `<div style="height:${block.height}px;font-size:0;line-height:${block.height}px;">&nbsp;</div>`;
  }
}

function rowHtml(block: DesignBlock, theme: DesignTheme): string {
  const cell = `padding:0 ${PADDING}px ${block.type === "spacer" ? 0 : 20}px;`;
  if (block.type !== "columns") {
    const align = "align" in block ? ` align="${block.align}"` : "";
    return `<tr><td${align} style="${cell}">${blockHtml(block, theme, INNER_WIDTH)}</td></tr>`;
  }
  const column = (side: ContentBlock) =>
    `<td class="column" width="${COLUMN_WIDTH}" valign="top" style="width:${COLUMN_WIDTH}px;"${"align" in side ? ` align="${side.align}"` : ""}>${blockHtml(side, theme, COLUMN_WIDTH)}</td>`;
  return `<tr><td style="${cell}"><table ${TABLE} width="100%"><tr>${column(block.left)}<td class="gap" width="${COLUMN_GAP}" style="width:${COLUMN_GAP}px;font-size:0;line-height:20px;">&nbsp;</td>${column(block.right)}</tr></table></td></tr>`;
}

function blockText(block: ContentBlock): string {
  switch (block.type) {
    case "heading":
      return block.text.trim();
    case "text": {
      const write = {
        text: (value: string) => value,
        link: (label: string, url: string) => (label === url ? url : `${label} (${url})`),
        bold: (content: string) => content,
        italic: (content: string) => content,
      };
      return textParts(block.text)
        .map(({ kind, lines }) =>
          lines.map((line) => `${kind === "list" ? "- " : ""}${inline(line, write)}`).join("\n"),
        )
        .join("\n\n");
    }
    case "button":
      return `${block.label.trim()}: ${block.url}`;
    case "image":
      return block.alt.trim();
    case "divider":
      return "---";
    case "spacer":
      return "";
  }
}

/** The HTML and plain-text bodies of an email made of blocks. The same design always gives the same. */
export function renderDesign(design: TemplateDesign): { html: string; text: string } {
  const { theme, blocks } = design;
  const phone = `@media (max-width:620px){.column{display:block!important;width:100%!important}.gap{display:block!important;width:100%!important;height:20px!important}}`;
  const html =
    `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><style>${phone}</style></head>` +
    `<body style="margin:0;padding:0;background-color:${theme.background};">` +
    `<table ${TABLE} width="100%" bgcolor="${theme.background}" style="background-color:${theme.background};"><tr><td align="center" style="padding:24px 12px;">` +
    `<table ${TABLE} width="${DESIGN_WIDTH}" bgcolor="#ffffff" style="width:100%;max-width:${DESIGN_WIDTH}px;background-color:#ffffff;border-radius:8px;">` +
    `<tr><td style="height:${PADDING}px;font-size:0;line-height:${PADDING}px;">&nbsp;</td></tr>` +
    blocks.map((block) => rowHtml(block, theme)).join("") +
    `<tr><td style="height:12px;font-size:0;line-height:12px;">&nbsp;</td></tr>` +
    `</table></td></tr></table></body></html>`;

  const text = blocks
    .flatMap((block) => (block.type === "columns" ? [block.left, block.right] : [block]))
    .map(blockText)
    .filter(Boolean)
    .join("\n\n");
  return { html, text };
}
