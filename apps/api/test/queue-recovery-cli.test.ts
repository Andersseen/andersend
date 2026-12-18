import { buildResolve } from "@andersseen/database";
import { describe, expect, it } from "vitest";
import {
  inspectStatements,
  resolveStatements,
  toLiteralSql,
  validateRecoveryArgs,
  type RecoveryArgs,
} from "../scripts/lib/recovery";

const base: RecoveryArgs = {
  command: "resolve",
  project: "andersseen-personal",
  remote: false,
  limit: 50,
  email: "email_123e4567-e89b-12d3-a456-426614174000",
  outcome: "failed",
  apply: false,
  acceptDuplicateRisk: false,
};

describe("queue:recovery argument validation", () => {
  it("requires an explicit project and a single email id", () => {
    expect(validateRecoveryArgs({ ...base, project: "" })).toMatch(/--project/);
    expect(validateRecoveryArgs({ ...base, email: "all" })).toMatch(/--email/);
    expect(validateRecoveryArgs({ ...base, email: "email_1' OR '1'='1" })).toMatch(/--email/);
    expect(validateRecoveryArgs({ ...base, limit: 5000 })).toMatch(/--limit/);
    expect(validateRecoveryArgs(base)).toBeNull();
  });

  it("requires a provider message id for sent and explicit consent for a duplicate-risk resend", () => {
    expect(validateRecoveryArgs({ ...base, outcome: "sent" })).toMatch(/provider-message-id/);
    expect(
      validateRecoveryArgs({ ...base, outcome: "sent", providerMessageId: "pm_1" }),
    ).toBeNull();
    expect(validateRecoveryArgs({ ...base, outcome: "resend", apply: true })).toMatch(/duplicate/);
    expect(
      validateRecoveryArgs({ ...base, outcome: "resend", apply: true, acceptDuplicateRisk: true }),
    ).toBeNull();
  });
});

describe("statement rendering", () => {
  it("escapes literals so values cannot alter the statement", () => {
    const sql = toLiteralSql({ sql: "SELECT ?1, ?2, ?", params: ["o'brien", null, 3] });
    expect(sql).toBe("SELECT 'o''brien', NULL, 3;");
  });

  it("scopes every resolve statement to the project and the delivery_unknown status", () => {
    for (const sql of resolveStatements(base)) {
      expect(sql).toContain("delivery_unknown");
      expect(sql).toContain("andersseen-personal");
    }
    expect(
      buildResolve({ projectSlug: "p", emailId: "e", outcome: "resend", now: new Date() }),
    ).toHaveLength(3);
  });

  it("the inspect report never selects message content or credentials", () => {
    const all = Object.values(inspectStatements("andersseen-personal", 10)).join("\n");
    for (const column of [
      "to_addresses",
      "subject",
      "html",
      "text",
      "variables",
      "key_hash",
      "provider_message_id",
      "error_message",
    ]) {
      expect(all).not.toContain(column);
    }
  });
});
