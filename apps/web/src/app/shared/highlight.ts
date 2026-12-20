/**
 * A deliberately tiny TypeScript / shell tokenizer for the static code samples on this page.
 * It returns plain tokens that the template renders with text interpolation, so no HTML string
 * is ever built or trusted (no innerHTML, no sanitizer bypass).
 */
export type TokenKind = "plain" | "keyword" | "string" | "comment" | "number" | "fn";

export interface Token {
  readonly kind: TokenKind;
  readonly text: string;
}

const KEYWORDS = new Set([
  "import",
  "from",
  "const",
  "let",
  "await",
  "async",
  "return",
  "if",
  "try",
  "catch",
  "throw",
  "new",
  "instanceof",
  "export",
  "interface",
  "true",
  "false",
]);

const TS_PATTERN =
  /(\/\/[^\n]*)|("(?:[^"\\]|\\.)*"|`(?:[^`\\]|\\.)*`|'(?:[^'\\]|\\.)*')|(\b\d+\b)|([A-Za-z_$][\w$]*)(?=\s*\()|([A-Za-z_$][\w$]*)/g;

const SHELL_PATTERN =
  /((?:^|(?<=\s))#[^\n]*)|("(?:[^"\\]|\\.)*"|`(?:[^`\\]|\\.)*`|'(?:[^'\\]|\\.)*')|(\b\d+\b)|([A-Za-z_$][\w$]*)(?=\s*\()|([A-Za-z_$][\w$]*)/g;

export function highlight(code: string, language: "ts" | "shell" = "ts"): Token[][] {
  return code.split("\n").map((line) => tokenizeLine(line, language));
}

function tokenizeLine(line: string, language: "ts" | "shell"): Token[] {
  const tokens: Token[] = [];
  let last = 0;
  for (const match of line.matchAll(language === "ts" ? TS_PATTERN : SHELL_PATTERN)) {
    const index = match.index ?? 0;
    if (index > last) tokens.push({ kind: "plain", text: line.slice(last, index) });
    const [text, comment, string, number, fn, word] = match;
    if (comment !== undefined) {
      // `//` is a comment only in TypeScript (in shell it is part of a URL); `#` only in shell,
      // and only at the start of a line or after whitespace.
      const isComment =
        language === "ts"
          ? comment.startsWith("//")
          : comment.startsWith("#") && (index === 0 || /\s/.test(line[index - 1] ?? ""));
      tokens.push({ kind: isComment ? "comment" : "plain", text });
    } else if (string !== undefined) tokens.push({ kind: "string", text });
    else if (number !== undefined) tokens.push({ kind: "number", text });
    else if (fn !== undefined) tokens.push({ kind: KEYWORDS.has(fn) ? "keyword" : "fn", text });
    else if (word !== undefined)
      tokens.push({ kind: language === "ts" && KEYWORDS.has(word) ? "keyword" : "plain", text });
    last = index + text.length;
  }
  if (last < line.length) tokens.push({ kind: "plain", text: line.slice(last) });
  return tokens;
}
