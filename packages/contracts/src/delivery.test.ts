import { describe, expect, it } from "vitest";
import { summarizeDelivery, type DeliveryResult, type DeliverySummary } from "./delivery";

describe("summarizeDelivery", () => {
  it.each<[DeliveryResult[], number, DeliverySummary]>([
    [["deferred"], 1, "pending"],
    [["delivered"], 1, "delivered"],
    [["bounced"], 1, "not_delivered"],
    [["rejected", "failed"], 2, "not_delivered"],
    // Someone has no news yet, so neither "delivered" nor "not delivered" is true for all.
    [["delivered"], 2, "partial"],
    [["bounced"], 2, "partial"],
    [["bounced", "deferred"], 2, "partial"],
    [["delivered", "bounced"], 2, "partial"],
    [["delivered", "complained"], 2, "complained"],
  ])("%j of %i recipients is %s", (results, total, summary) => {
    expect(summarizeDelivery(results, total)).toBe(summary);
  });
});
