/**
 * Helpers that keep unexpected failures diagnosable WITHOUT their message or stack, which can echo
 * API keys, Authorization headers, recipient addresses, subjects, template variables (one-time
 * codes), D1 statement parameters or provider secrets.
 */

const SAFE_NAME = /^[A-Za-z][A-Za-z0-9_.]{0,63}$/;

/** The constructor/`name` of a thrown value when it is a plain identifier; otherwise a constant. */
export function safeErrorName(error: unknown): string {
  const name = error instanceof Error ? error.name : typeof error;
  return SAFE_NAME.test(name) ? name : "UnknownError";
}

/** Coarse, stable classification for dashboards and alerts (never derived from message text). */
export function safeErrorCode(error: unknown): string {
  const name = safeErrorName(error);
  if (name === "D1_ERROR" || name === "D1Error") return "database_error";
  if (name === "TypeError" || name === "RangeError" || name === "SyntaxError")
    return "runtime_error";
  return "unexpected_error";
}
