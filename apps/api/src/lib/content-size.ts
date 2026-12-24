import { AppError } from "./errors";

/**
 * Limit for everything variable-sized stored for one message or template, in UTF-8 bytes AFTER
 * rendering. D1 rejects rows above 2,000,000 bytes; the difference leaves room for addresses and
 * metadata. Two 500,000-character ASCII bodies fit.
 */
export const MAX_CONTENT_BYTES = 1_500_000;

type Part = string | Record<string, unknown> | null;

/** Rejects content that D1 could not store, instead of failing with a 500 at the INSERT. */
export function assertContentSize(...parts: Part[]): void {
  const encoder = new TextEncoder();
  let bytes = 0;
  for (const part of parts) {
    if (part === null) continue;
    bytes += encoder.encode(typeof part === "string" ? part : JSON.stringify(part)).length;
  }
  if (bytes > MAX_CONTENT_BYTES) {
    throw new AppError(
      "validation_error",
      `Subject, bodies and variables may not exceed ${MAX_CONTENT_BYTES} bytes in total`,
    );
  }
}
