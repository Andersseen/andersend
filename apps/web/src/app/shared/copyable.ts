/** What the copy button takes: the code itself, or only the commands when it is a shell sample. */
export function copyable(code: string, language: "ts" | "shell" | "http"): string {
  if (language !== "shell") return code;
  return code
    .split("\n")
    .filter((line) => !/^\s*#/.test(line))
    .map((line) => line.replace(/\s+#\s.*$/, ""))
    .join("\n")
    .replace(/\n{2,}/g, "\n")
    .trim();
}
