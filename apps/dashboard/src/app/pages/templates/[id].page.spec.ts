import { provideZonelessChangeDetection } from "@angular/core";
import { ActivatedRoute, convertToParamMap, provideRouter } from "@angular/router";
import type { Template } from "@andersseen/contracts";
import { fireEvent, render, screen, waitFor } from "@testing-library/angular";
import userEvent from "@testing-library/user-event";
import { provideToastConfig } from "ng-primitives/toast";
import { describe, expect, it, vi } from "vitest";
import { ApiClientService } from "../../core/api-client.service";
import TemplateDetailsPage, { routeMeta } from "./[id].page";

const template: Template = {
  id: "tmpl_1",
  projectId: "proj_1",
  slug: "welcome",
  name: "Welcome",
  subject: "Hi {{name}}",
  html: '<p style="color: red">{{actionUrl}}</p>',
  text: "{{actionUrl}}",
  variables: { name: "Ana", old: "no longer used" },
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

async function setup() {
  const update = vi.fn().mockImplementation(async (_id, input) => ({ ...template, ...input }));
  const view = await render(TemplateDetailsPage, {
    providers: [
      provideZonelessChangeDetection(),
      provideRouter([]),
      provideToastConfig({}),
      {
        provide: ActivatedRoute,
        useValue: { snapshot: { paramMap: convertToParamMap({ id: template.id }) } },
      },
      {
        provide: ApiClientService,
        useValue: {
          client: { templates: { get: vi.fn().mockResolvedValue(template), update } },
        },
      },
    ],
  });
  await screen.findByRole("heading", { name: "Welcome" });
  return { ...view, update };
}

/** Runs the guard the router runs, and says whether it asked. */
function leave(page: TemplateDetailsPage, answer: boolean) {
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(answer);
  const guard = (routeMeta as { canDeactivate: Array<(page: unknown) => boolean> })
    .canDeactivate[0]!;
  const allowed = guard(page);
  const asked = confirm.mock.calls.length > 0;
  confirm.mockRestore();
  return { allowed, asked };
}

describe("TemplateDetailsPage", () => {
  it("offers one named field per variable the content uses", async () => {
    await setup();
    expect(screen.getByRole("textbox", { name: "name" })).toHaveValue("Ana");
    expect(screen.getByRole("textbox", { name: "actionUrl" })).toHaveValue("");
    expect(screen.queryByRole("textbox", { name: "old" })).toBeNull();

    fireEvent.input(screen.getByRole("textbox", { name: "Plain-text body" }), {
      target: { value: "{{actionUrl}} {{expiresIn}}" },
    });
    expect(await screen.findByRole("textbox", { name: "expiresIn" })).toBeInTheDocument();
  });

  it("previews inline styles instead of stripping them", async () => {
    await setup();
    const preview = screen.getByTitle<HTMLIFrameElement>("Email HTML preview");
    expect(preview.getAttribute("srcdoc")).toContain('style="color: red"');
    expect(preview).toHaveAttribute("sandbox", "");
  });

  it("warns before leaving with unsaved changes, and not after saving", async () => {
    const { fixture, update } = await setup();
    const page = fixture.componentInstance;
    expect(leave(page, false)).toEqual({ allowed: true, asked: false });

    const user = userEvent.setup();
    await user.type(screen.getByRole("textbox", { name: "actionUrl" }), "https://x.test");
    expect(leave(page, false)).toEqual({ allowed: false, asked: true });
    expect(leave(page, true)).toEqual({ allowed: true, asked: true });
    const closing = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(closing);
    expect(closing.defaultPrevented).toBe(true);

    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(update.mock.calls[0]![1].variables).toEqual({
      name: "Ana",
      actionUrl: "https://x.test",
    });
    await waitFor(() => expect(leave(page, false)).toEqual({ allowed: true, asked: false }));
  });

  it("names a placeholder it cannot fill and does not save until it is fixed", async () => {
    const { update } = await setup();
    const body = screen.getByRole("textbox", { name: "Plain-text body" });
    fireEvent.input(body, { target: { value: "Hi {{first-name}}" } });
    expect(
      await screen.findByText(/\{\{first-name\}\}/, { selector: "volt-error *, volt-error" }),
    ).toBeInTheDocument();

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(update).not.toHaveBeenCalled();

    fireEvent.input(body, { target: { value: "Hi {{first_name}}" } });
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
  });
});
