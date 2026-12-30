import { provideZonelessChangeDetection } from "@angular/core";
import { Router } from "@angular/router";
import { render, screen, waitFor } from "@testing-library/angular";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ApiClientService } from "../../core/api-client.service";
import SendEmailPage from "./new.page";

function createApiClientMock() {
  return {
    client: {
      templates: { list: vi.fn().mockResolvedValue([]) },
      emails: { send: vi.fn().mockResolvedValue({ id: "email_123", status: "queued" }) },
    },
  };
}

describe("SendEmailPage", () => {
  it("shows accessible validation errors and does not call the API when required fields are missing", async () => {
    const apiClientMock = createApiClientMock();
    const user = userEvent.setup();

    await render(SendEmailPage, {
      providers: [
        provideZonelessChangeDetection(),
        { provide: ApiClientService, useValue: apiClientMock },
        { provide: Router, useValue: { navigate: vi.fn().mockResolvedValue(true) } },
      ],
    });

    const submitButton = await screen.findByRole("button", { name: /send email/i });
    await user.click(submitButton);

    expect(await screen.findByText(/at least one recipient is required/i)).toBeInTheDocument();
    expect(
      await screen.findByText(/provide a subject and html or plain-text content/i),
    ).toBeInTheDocument();
    expect(apiClientMock.client.emails.send).not.toHaveBeenCalled();
  });

  it("sends the email and navigates to the details page on successful submission", async () => {
    const apiClientMock = createApiClientMock();
    const navigate = vi.fn().mockResolvedValue(true);
    const user = userEvent.setup();

    await render(SendEmailPage, {
      providers: [
        provideZonelessChangeDetection(),
        { provide: ApiClientService, useValue: apiClientMock },
        { provide: Router, useValue: { navigate } },
      ],
    });

    await user.type(await screen.findByLabelText(/to/i), "user@example.com");
    await user.type(screen.getByLabelText(/subject/i), "Hello there");
    await user.type(screen.getByLabelText(/html body/i), "<p>Hi</p>");
    await user.click(screen.getByRole("button", { name: /send email/i }));

    await waitFor(() => {
      expect(apiClientMock.client.emails.send).toHaveBeenCalledTimes(1);
    });

    expect(apiClientMock.client.emails.send).toHaveBeenCalledWith(
      expect.objectContaining({
        to: ["user@example.com"],
        subject: "Hello there",
        html: "<p>Hi</p>",
      }),
    );
    await waitFor(() => {
      expect(navigate).toHaveBeenCalledWith(["/emails", "email_123"]);
    });
  });

  it("shows template examples as placeholders and never submits them", async () => {
    const template = {
      id: "tmpl_1",
      slug: "welcome",
      name: "Welcome",
      subject: "Hi {{name}}",
      html: "<p>{{actionUrl}}</p>",
      text: "{{actionUrl}} {{noExample}}",
      variables: { name: "Andrii", actionUrl: "https://example.test/verify/abc123", unused: "x" },
    };
    const apiClientMock = createApiClientMock();
    apiClientMock.client.templates = {
      list: vi.fn().mockResolvedValue([template]),
      preview: vi.fn().mockResolvedValue({ subject: "", html: "", text: "", missingVariables: [] }),
    } as never;
    const send = apiClientMock.client.emails.send;
    const user = userEvent.setup();

    const { container } = await render(SendEmailPage, {
      providers: [
        provideZonelessChangeDetection(),
        { provide: ApiClientService, useValue: apiClientMock },
        { provide: Router, useValue: { navigate: vi.fn().mockResolvedValue(true) } },
      ],
    });
    await screen.findByRole("option", { name: "Welcome" });
    await user.selectOptions(screen.getByRole("combobox", { name: "Template" }), "welcome");

    const field = async (name: string) =>
      waitFor(() => {
        const input = container.querySelector<HTMLInputElement>(`input#var-${name}`);
        expect(input).not.toBeNull();
        return input!;
      });
    expect(await field("name")).toHaveValue("");
    expect(await field("name")).toHaveAttribute("placeholder", "Example: Andrii");
    // Each field is announced by its own name, not by the group's.
    expect(screen.getByRole("textbox", { name: "name" })).toBe(await field("name"));
    expect(screen.getByRole("textbox", { name: "actionUrl" })).toBe(await field("actionUrl"));
    // Fields follow the content: used-without-example is listed, example-without-use is not.
    expect(await field("noExample")).toHaveValue("");
    expect(container.querySelector("#var-unused")).toBeNull();

    await user.type(container.querySelector("textarea#to")!, "user@example.com");
    await user.type(await field("name"), "Ana");
    await user.type(await field("actionUrl"), "   ");
    await user.click(screen.getByRole("button", { name: /send email/i }));
    expect(await screen.findByText("actionUrl is required.")).toBeInTheDocument();
    expect(send).not.toHaveBeenCalled();

    await user.clear(await field("actionUrl"));
    await user.type(await field("actionUrl"), "https://real.test");
    await user.type(await field("noExample"), "ok");
    await user.click(screen.getByRole("button", { name: /send email/i }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(send.mock.calls[0]![0].variables).toEqual({
      name: "Ana",
      actionUrl: "https://real.test",
      noExample: "ok",
    });
  });
});
