import { provideZonelessChangeDetection } from "@angular/core";
import { render, screen } from "@testing-library/angular";
import { describe, expect, it } from "vitest";
import { AppStatusBadge } from "./status-badge";

const providers = [provideZonelessChangeDetection()];

describe("AppStatusBadge", () => {
  it("renders the human-readable label for a status", async () => {
    await render(AppStatusBadge, { inputs: { status: "delivered" }, providers });
    expect(screen.getByText("Delivered")).toBeInTheDocument();
  });

  it("applies success styling for delivered emails", async () => {
    const { container } = await render(AppStatusBadge, {
      inputs: { status: "delivered" },
      providers,
    });
    expect(container.querySelector("span")).toHaveClass("text-success");
  });

  it("applies destructive styling for failed emails", async () => {
    const { container } = await render(AppStatusBadge, { inputs: { status: "failed" }, providers });
    expect(container.querySelector("span")).toHaveClass("text-destructive");
    expect(screen.getByText("Failed")).toBeInTheDocument();
  });

  it("labels an uncertain provider outcome without calling it failed", async () => {
    await render(AppStatusBadge, { inputs: { status: "delivery_unknown" }, providers });
    expect(screen.getByText("Delivery unknown")).toBeInTheDocument();
    expect(screen.queryByText("Failed")).not.toBeInTheDocument();
  });

  it("applies muted styling for queued emails", async () => {
    const { container } = await render(AppStatusBadge, { inputs: { status: "queued" }, providers });
    expect(container.querySelector("span")).toHaveClass("text-muted-foreground");
    expect(screen.getByText("Queued")).toBeInTheDocument();
  });

  it.each([
    ["delivered", "Delivered"],
    ["not_delivered", "Not delivered"],
    ["partial", "Partly delivered"],
    ["complained", "Marked as spam"],
    ["pending", "Sent"],
  ] as const)("shows a sent email whose delivery is %s as %s", async (summary, label) => {
    await render(AppStatusBadge, {
      inputs: { status: "sent", delivery: { summary, recipients: [] } },
      providers,
    });
    expect(screen.getByText(label)).toBeInTheDocument();
  });
});
