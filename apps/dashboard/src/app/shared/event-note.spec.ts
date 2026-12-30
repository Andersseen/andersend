import { describe, expect, it } from "vitest";
import { formatDateTime } from "./format";
import { eventNote } from "./event-note";

const retryAt = "2026-01-01T10:00:00.000Z";

describe("eventNote", () => {
  it("explains a wait for the daily quota and when the email is tried again", () => {
    const note = eventNote({
      type: "retry_scheduled",
      payload: { code: "e_daily_limit_exceeded", retryAt },
      createdAt: retryAt,
    });
    expect(note).toContain("daily sending quota");
    expect(note).toContain(formatDateTime(retryAt));
  });

  it("shows only the time of an ordinary retry", () => {
    const payload = { code: "e_rate_limit_exceeded", attempt: 1, retryAt };
    expect(eventNote({ type: "retry_scheduled", payload, createdAt: retryAt })).toBe(
      `Next try: ${formatDateTime(retryAt)}.`,
    );
  });

  it("explains an email that failed because of the quota", () => {
    const failed = {
      type: "failed" as const,
      payload: { code: "e_daily_limit_exceeded" },
      createdAt: "2026-01-01T10:00:00.000Z",
    };
    expect(eventNote(failed, "2026-01-01T10:15:00.000Z")).toContain(
      "would expire before the next try",
    );
    expect(eventNote(failed, "2026-01-05T10:00:00.000Z")).toContain("48 hours");
    expect(eventNote(failed, null)).toContain("48 hours");
  });

  it("says nothing for other events or without a time", () => {
    expect(
      eventNote({ type: "failed", payload: { code: "message_expired" }, createdAt: retryAt }),
    ).toBeNull();
    expect(
      eventNote({ type: "retry_scheduled", payload: { source: "operator" }, createdAt: retryAt }),
    ).toBeNull();
    expect(eventNote({ type: "retry_scheduled", payload: null, createdAt: retryAt })).toBeNull();
  });
});
