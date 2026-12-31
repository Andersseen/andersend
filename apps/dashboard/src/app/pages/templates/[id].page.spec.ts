import { provideZonelessChangeDetection } from "@angular/core";
import { ActivatedRoute, convertToParamMap, provideRouter } from "@angular/router";
import type { Template } from "@andersseen/contracts";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/angular";
import userEvent from "@testing-library/user-event";
import { provideToastConfig } from "ng-primitives/toast";
import { describe, expect, it, vi } from "vitest";
import { ApiClientService } from "../../core/api-client.service";
import TemplateDetailsPage, { routeMeta } from "./[id].page";

const welcome: Template = {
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

const blocks: Template = {
  ...welcome,
  html: "generated",
  text: "generated",
  design: {
    version: 1,
    theme: { primary: "#c2410c", background: "#f5f5f4", font: "sans" },
    blocks: [
      { type: "heading", text: "Hi {{name}}", level: 1, align: "left" },
      { type: "text", text: "Some **words**", align: "left" },
    ],
  },
};

async function setup(template: Template = welcome) {
  const send = vi.fn().mockResolvedValue({ id: "email_1", status: "queued" });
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
          client: {
            templates: { get: vi.fn().mockResolvedValue(template), update },
            emails: { send },
          },
        },
      },
    ],
  });
  await screen.findByRole("heading", { name: "Welcome" });
  return { ...view, update, send };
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

describe("a template made of blocks", () => {
  const order = () =>
    screen.getAllByRole("button", { expanded: false }).map((button) => button.textContent?.trim());

  it("saves the blocks, and never the bodies that come from them", async () => {
    const { fixture, update } = await setup(blocks);
    const user = userEvent.setup();
    expect(fixture.componentInstance.hasUnsavedChanges()).toBe(false);
    expect(screen.queryByRole("textbox", { name: "HTML body" })).toBeNull();

    await user.click(screen.getByRole("button", { name: /^Text/, expanded: false }));
    fireEvent.input(screen.getByRole("textbox", { name: "Text" }), {
      target: { value: "New {{code}}" },
    });
    expect(await screen.findByRole("textbox", { name: "code" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    const sent = update.mock.calls[0]![1];
    expect(sent.design.blocks[1]).toEqual({ type: "text", text: "New {{code}}", align: "left" });
    expect(sent).not.toHaveProperty("html");
    expect(sent).not.toHaveProperty("text");
    await waitFor(() => expect(fixture.componentInstance.hasUnsavedChanges()).toBe(false));
  });

  it("moves a block with the keyboard, keeps the focus and says where it went", async () => {
    await setup(blocks);
    const user = userEvent.setup();
    screen.getByRole("button", { name: "Move text, block 2, up" }).focus();
    await user.keyboard("{Enter}");
    expect(await screen.findByText("Text moved to place 1 of 2.")).toBeInTheDocument();
    expect(order()[0]).toMatch(/^Text/);
    // It is the first one now, so the other arrow is the one that can still be used.
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Move text, block 1, down" })).toHaveFocus(),
    );
  });

  it("brings back a deleted block to its place", async () => {
    await setup(blocks);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /^Heading/, expanded: false }));
    await user.click(screen.getByRole("button", { name: "Delete" }));
    expect(screen.queryByRole("button", { name: /^Heading Hi/ })).toBeNull();
    await user.click(await screen.findByRole("button", { name: "Undo" }));
    expect(await screen.findByRole("button", { name: /^Heading/, expanded: true })).toHaveFocus();
  });

  it("opens the block that is not finished instead of saving", async () => {
    const { update, send } = await setup(blocks);
    const user = userEvent.setup();
    const add = screen.getByRole("group", { name: "Add a block" });
    await user.click(within(add).getByRole("button", { name: "Button" }));
    expect(await screen.findByRole("textbox", { name: "Button text" })).toHaveFocus();
    expect(screen.queryByText("Write what the button says.")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText("Write what the button says.")).toBeInTheDocument();
    expect(update).not.toHaveBeenCalled();

    await user.type(screen.getByRole("textbox", { name: "Send a test to" }), "me@example.com");
    await user.click(screen.getByRole("button", { name: "Send test" }));
    expect(send).not.toHaveBeenCalled();
  });

  it("becomes HTML only after asking, and says so when it is saved", async () => {
    const { fixture, update } = await setup(blocks);
    const user = userEvent.setup();
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValue(true);
    await user.click(screen.getByRole("button", { name: "Turn into HTML" }));
    expect(screen.queryByRole("textbox", { name: "HTML body" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Turn into HTML" }));
    confirm.mockRestore();
    expect(await screen.findByRole("textbox", { name: "Plain-text body" })).toHaveValue(
      "Hi {{name}}\n\nSome words",
    );
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(update.mock.calls[0]![1]).toMatchObject({
      design: null,
      html: expect.stringContaining("<strong>words</strong>"),
    });
    await waitFor(() => expect(fixture.componentInstance.hasUnsavedChanges()).toBe(false));
  });
});

describe("the test email", () => {
  it("sends the preview, with its examples, and only when every variable has one", async () => {
    const { send } = await setup();
    const user = userEvent.setup();
    await user.type(screen.getByRole("textbox", { name: "Send a test to" }), "me@example.com");
    await user.click(screen.getByRole("button", { name: "Send test" }));
    expect(await screen.findByText("Write an example for actionUrl first.")).toBeInTheDocument();
    expect(send).not.toHaveBeenCalled();

    await user.type(screen.getByRole("textbox", { name: "actionUrl" }), "https://x.test");
    await user.click(screen.getByRole("button", { name: "Send test" }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(send).toHaveBeenCalledWith({
      to: ["me@example.com"],
      subject: "[Test] Hi Ana",
      html: '<p style="color: red">https://x.test</p>',
      text: "https://x.test",
    });
    expect(await screen.findByRole("link", { name: "See how it goes" })).toHaveAttribute(
      "href",
      "/emails/email_1",
    );
  });
});
