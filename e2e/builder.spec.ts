/** The email builder: from a new template to a test email, against the real local API. */
import { expect, test, type Locator, type Page } from "@playwright/test";

const IMAGE = "https://images.example/header.png";

const blocks = (page: Page) => page.locator("app-design-editor li [data-toggle]");
const names = async (page: Page) =>
  (await blocks(page).allTextContents()).map((text) => text.trim().split(/\s|(?=[A-Z])/)[0]);

async function newTemplate(page: Page) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/templates");
  await page.getByRole("link", { name: "New template" }).click();
  await page.getByRole("textbox", { name: "Name" }).fill(`Reserva única ${Date.now()}`);
  await expect(page.getByRole("textbox", { name: "Slug" })).toHaveValue(/^reserva-unica-\d+$/);
  await page.getByRole("button", { name: "Create template" }).click();
  await expect(page.getByRole("heading", { name: /^Reserva única/ })).toBeVisible();
  await expect(blocks(page)).toHaveCount(2);
}

const add = (page: Page, name: string) =>
  page.getByRole("group", { name: "Add a block" }).getByRole("button", { name }).click();

async function save(page: Page) {
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Template saved.")).toBeVisible();
}

const centre = async (locator: Locator) => {
  const box = (await locator.boundingBox())!;
  return [box.x + box.width / 2, box.y + box.height / 2] as const;
};

test("a template made of blocks is ordered, saved and sent as a test", async ({ page }) => {
  await newTemplate(page);
  await add(page, "Button");
  await page.getByRole("textbox", { name: "Button text" }).fill("Open");
  await page.getByRole("textbox", { name: "Link" }).fill("https://example.com/{{code}}");
  await page.getByRole("textbox", { name: "code" }).fill("A1");

  await page.getByRole("button", { name: "Move button, block 3, up" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Move button, block 2, up" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Button moved to place 1 of 3.")).toBeVisible();
  expect(await names(page)).toEqual(["Button", "Heading", "Text"]);

  // Closed blocks have the same height, so the pointer knows where each one is.
  await blocks(page).first().click();
  const handles = page.locator("app-design-editor .cdk-drag-handle");
  await handles.first().scrollIntoViewIfNeeded();
  const [x, from] = await centre(handles.first());
  const [, to] = await centre(handles.last());
  await page.mouse.move(x, from);
  await page.mouse.down();
  await page.mouse.move(x, from + 20, { steps: 4 });
  await page.mouse.move(x, to + 10, { steps: 10 });
  await page.mouse.up();
  await expect.poll(() => names(page)).toEqual(["Heading", "Text", "Button"]);

  await save(page);
  await page.reload();
  await expect(blocks(page)).toHaveCount(3);
  expect(await names(page)).toEqual(["Heading", "Text", "Button"]);
  const email = page.frameLocator("app-email-preview iframe");
  await expect(email.getByText("Open", { exact: true })).toBeVisible();

  await page.getByRole("textbox", { name: "Send a test to" }).fill("test@example.com");
  await page.getByRole("button", { name: "Send test" }).click();
  await page.getByRole("link", { name: "See how it goes" }).click();
  await expect(page.getByRole("heading", { name: /^\[Test\] Reserva única/ })).toBeVisible();
});

test("the preview imitates a phone, and only it loads images", async ({ page }) => {
  let requests = 0;
  await page.route(IMAGE, (route) => {
    requests++;
    return route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="100"/>',
    });
  });
  await newTemplate(page);
  await add(page, "Image");
  await page.getByRole("textbox", { name: "Image address" }).fill(IMAGE);
  await page.getByRole("textbox", { name: "Description" }).fill("Header");
  await add(page, "Two columns");
  await page.getByRole("textbox", { name: "Text", exact: true }).first().fill("Left side");
  await page.getByRole("textbox", { name: "Text", exact: true }).last().fill("Right side");

  const email = page.frameLocator("app-email-preview iframe");
  const top = async (text: string) => (await email.getByText(text).boundingBox())!.y;
  await expect.poll(async () => (await top("Left side")) - (await top("Right side"))).toBe(0);
  await page.getByText("Phone", { exact: true }).click();
  await expect
    .poll(async () => (await top("Right side")) - (await top("Left side")))
    .toBeGreaterThan(10);
  await expect.poll(() => requests).toBeGreaterThan(0);

  await page.getByRole("textbox", { name: "Send a test to" }).fill("test@example.com");
  await page.getByRole("button", { name: "Send test" }).click();
  const link = page.getByRole("link", { name: "See how it goes" });
  await expect(link).toBeVisible();
  await save(page);
  const before = requests;
  await link.click();
  await expect(page.frameLocator("app-email-preview iframe").getByText("Right side")).toBeVisible();
  expect(requests).toBe(before);
});
