import { describe, expect, it } from "vitest";
import { mapEmailEventRow, mapEmailRow, mapTemplateRow, sanitizeEventPayload } from "./mappers";
import type { EmailRow, TemplateRow } from "./rows";

const baseEmailRow: EmailRow = {
  id: "email_1",
  project_id: "proj_1",
  provider_message_id: "mock_123",
  from_address: "Andersend <no-reply@andersseen.dev>",
  to_addresses: '["user@example.com"]',
  cc_addresses: "[]",
  bcc_addresses: "[]",
  reply_to: null,
  subject: "Hello",
  template_id: null,
  template_slug: null,
  status: "delivered",
  sensitive: 0,
  content_state: "stored",
  expires_at: null,
  error_code: null,
  error_message: null,
  queued_at: "2026-07-01T00:00:00.000Z",
  sent_at: "2026-07-01T00:00:01.000Z",
  delivered_at: "2026-07-01T00:00:02.000Z",
  failed_at: null,
  deliveries: "[]",
  created_at: "2026-07-01T00:00:00.000Z",
  updated_at: "2026-07-01T00:00:02.000Z",
};

describe("mapEmailRow", () => {
  it("parses JSON array columns", () => {
    const mapped = mapEmailRow(baseEmailRow);
    expect(mapped.to).toEqual(["user@example.com"]);
    expect(mapped.status).toBe("delivered");
  });

  it("falls back to an empty array for malformed JSON", () => {
    const mapped = mapEmailRow({ ...baseEmailRow, to_addresses: "not-json" });
    expect(mapped.to).toEqual([]);
  });

  it("never carries body, variables or idempotency key in the mapped shape", () => {
    const mapped = mapEmailRow(baseEmailRow) as Record<string, unknown>;
    for (const key of ["html", "text", "variables", "idempotencyKey"]) {
      expect(mapped).not.toHaveProperty(key);
    }
  });

  it("reports the content state: stored, sensitive or purged", () => {
    expect(mapEmailRow(baseEmailRow).contentState).toBe("stored");
    expect(mapEmailRow({ ...baseEmailRow, sensitive: 1 }).contentState).toBe("sensitive");
    expect(
      mapEmailRow({ ...baseEmailRow, sensitive: 1, content_state: "purged" }).contentState,
    ).toBe("purged");
    expect(mapEmailRow({ ...baseEmailRow, sensitive: 1 }).sensitive).toBe(true);
  });
});

describe("event payload projection", () => {
  it("keeps only short operational scalars under known keys", () => {
    expect(
      sanitizeEventPayload({
        code: "E_X",
        attempt: 2,
        providerMessageId: "pm_1",
        message: "recipient@example.com asked for code 123456",
        variables: { code: "123456" },
        reason: "x".repeat(500),
      }),
    ).toEqual({ code: "E_X", attempt: 2, providerMessageId: "pm_1" });
    expect(sanitizeEventPayload({ message: "secret" })).toBeNull();
    expect(sanitizeEventPayload(null)).toBeNull();
  });

  it("applies the projection when mapping stored events", () => {
    const event = mapEmailEventRow({
      id: "evt_1",
      email_id: "email_1",
      type: "failed",
      payload: JSON.stringify({ code: "E_X", message: "to user@example.com" }),
      created_at: "2026-07-01T00:00:00.000Z",
    });
    expect(event.payload).toEqual({ code: "E_X" });
  });
});

describe("mapTemplateRow", () => {
  it("defaults variables to an empty object when null", () => {
    const row: TemplateRow = {
      id: "tmpl_1",
      project_id: "proj_1",
      name: "Welcome",
      slug: "welcome",
      subject: "Hi {{name}}",
      html: "<p>Hi {{name}}</p>",
      text: "Hi {{name}}",
      variables: "null",
      created_at: "2026-07-01T00:00:00.000Z",
      updated_at: "2026-07-01T00:00:00.000Z",
    };

    const mapped = mapTemplateRow(row);
    expect(mapped.variables).toEqual({});
  });
});
