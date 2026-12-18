import { describe, expect, it } from "vitest";
import { canTransitionEmailStatus } from "./email-status";

describe("canTransitionEmailStatus", () => {
  it("allows queued to processing", () => {
    expect(canTransitionEmailStatus("queued", "processing")).toBe(true);
  });

  it("allows processing to delivered", () => {
    expect(canTransitionEmailStatus("processing", "delivered")).toBe(true);
  });

  it("rejects delivered to processing", () => {
    expect(canTransitionEmailStatus("delivered", "processing")).toBe(false);
  });

  it("rejects a status transitioning to itself", () => {
    expect(canTransitionEmailStatus("queued", "queued")).toBe(false);
  });

  it("rejects skipping backwards from failed", () => {
    expect(canTransitionEmailStatus("failed", "sent")).toBe(false);
  });
});

describe("recovery transitions", () => {
  it("allows releasing or retrying a processing email back to queued", () => {
    expect(canTransitionEmailStatus("processing", "queued")).toBe(true);
  });

  it("allows an uncertain provider outcome and its explicit operator resolution", () => {
    expect(canTransitionEmailStatus("processing", "delivery_unknown")).toBe(true);
    for (const to of ["queued", "sent", "delivered", "failed"] as const) {
      expect(canTransitionEmailStatus("delivery_unknown", to)).toBe(true);
    }
  });

  it("keeps terminal statuses terminal", () => {
    expect(canTransitionEmailStatus("delivered", "queued")).toBe(false);
    expect(canTransitionEmailStatus("failed", "queued")).toBe(false);
    expect(canTransitionEmailStatus("sent", "queued")).toBe(false);
  });
});
