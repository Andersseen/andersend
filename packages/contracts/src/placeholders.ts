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
