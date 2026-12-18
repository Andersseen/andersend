/**
 * One definition of a valid `Idempotency-Key`, shared by the API and the SDK so both reject the
 * same values. Visible ASCII only (no spaces or control characters): HTTP header values are
 * trimmed and are not reliably transported as anything else.
 */
export const IDEMPOTENCY_KEY_MAX_LENGTH = 255;

const IDEMPOTENCY_KEY_PATTERN = /^[\x21-\x7e]+$/;

export function isValidIdempotencyKey(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= IDEMPOTENCY_KEY_MAX_LENGTH &&
    IDEMPOTENCY_KEY_PATTERN.test(value)
  );
}
