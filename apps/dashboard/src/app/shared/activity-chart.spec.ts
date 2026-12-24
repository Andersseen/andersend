import { provideZonelessChangeDetection } from "@angular/core";
import { render, screen } from "@testing-library/angular";
import { describe, expect, it } from "vitest";
import { AppActivityChart } from "./activity-chart";

describe("AppActivityChart", () => {
  it("draws emails that stay at `sent`, as they do in production", async () => {
    const { container } = await render(AppActivityChart, {
      inputs: { data: [{ date: "2026-01-05", sent: 3, delivered: 0, failed: 1 }] },
      providers: [provideZonelessChangeDetection()],
    });

    const height = (color: string) =>
      container.querySelector<HTMLElement>(`[role="img"] .${color}`)!.style.height;
    expect(height("bg-info")).toBe("75%");
    expect(height("bg-destructive")).toBe("25%");
    expect(screen.getByRole("img", { name: /Mon: 3 sent, 0 delivered, 1 failed/ })).toBeVisible();
  });
});
