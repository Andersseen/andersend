import { provideZonelessChangeDetection } from "@angular/core";
import { render, screen } from "@testing-library/angular";
import { describe, expect, it } from "vitest";
import { AppDeliveryCard } from "./delivery-card";

const providers = [provideZonelessChangeDetection()];
const at = "2026-12-30T22:51:49.162Z";
const recipients = [
  { field: "to" as const, position: 0, result: "delivered" as const, code: null, at },
  { field: "cc" as const, position: 0, result: "bounced" as const, code: "5.1.1", at },
];
const email = { to: ["ana@example.com"], cc: ["old@example.com"], bcc: [] };

describe("AppDeliveryCard", () => {
  it("says what happened to each recipient, with the code", async () => {
    await render(AppDeliveryCard, {
      inputs: { email: { ...email, delivery: { summary: "partial", recipients } } },
      providers,
    });
    const [ana, old] = screen.getAllByRole("listitem");
    expect(ana).toHaveTextContent("Delivered · ana@example.com");
    expect(old).toHaveTextContent("Bounced · old@example.com");
    expect(old).toHaveTextContent("Code 5.1.1.");
  });

  it("keeps the results when the addresses were erased", async () => {
    await render(AppDeliveryCard, {
      inputs: {
        email: { to: [], cc: [], bcc: [], delivery: { summary: "partial", recipients } },
      },
      providers,
    });
    expect(screen.getByText(/Recipient 1 in cc/)).toBeInTheDocument();
  });

  it("does not guess when there is no news", async () => {
    await render(AppDeliveryCard, { inputs: { email: { ...email, delivery: null } }, providers });
    expect(screen.getByText("No news from the recipient's server yet.")).toBeInTheDocument();
  });
});
