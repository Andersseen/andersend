import { describe, expect, it } from "vitest";
import { formatDateTime } from "./format";
import { retryNote } from "./retry-note";

const retryAt = "2026-01-01T10:00:00.000Z";

describe("retryNote", () => {
  it("explains a wait for the daily quota and when the email is tried again", () => {
    const note = retryNote({
      type: "retry_scheduled",
      payload: { code: "e_daily_limit_exceeded", retryAt },
    });
    expect(note).toContain("daily sending quota");
    expect(note).toContain(formatDateTime(retryAt));
  });

  it("shows only the time of an ordinary retry", () => {
    const payload = { code: "e_rate_limit_exceeded", attempt: 1, retryAt };
    expect(retryNote({ type: "retry_scheduled", payload })).toBe(
      `Next try: ${formatDateTime(retryAt)}.`,
    );
  });

  it("says nothing for other events or without a time", () => {
    expect(retryNote({ type: "failed", payload: { code: "e_daily_limit_exceeded" } })).toBeNull();
    expect(retryNote({ type: "retry_scheduled", payload: { source: "operator" } })).toBeNull();
    expect(retryNote({ type: "retry_scheduled", payload: null })).toBeNull();
  });
});
