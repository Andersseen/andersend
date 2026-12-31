/** One dashboard with several projects: the built Worker on 8790 has a key for each. */
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const SEVERAL = "http://localhost:8790";

test("asks which project an address without one belongs to", async ({ page }) => {
  await page.goto(`${SEVERAL}/emails`);
  const notice = page.getByRole("alert");
  await expect(notice).toContainText("Choose a project");
  await notice.getByRole("link", { name: "personal" }).click();
  await expect(page).toHaveURL(`${SEVERAL}/p/personal/`);
  await expect(page.getByText("Sent today")).toBeVisible();
});

test("does not show another project for an unknown one", async ({ page }) => {
  await page.goto(`${SEVERAL}/p/nobody/api-keys`);
  await expect(page.getByRole("alert")).toContainText('does not manage "nobody"');
  await expect(page.getByRole("heading", { name: "API keys" })).toHaveCount(0);
});

test("keeps the project while moving around, reloading and skipping to the content", async ({
  page,
}) => {
  await page.goto(`${SEVERAL}/p/personal/`);
  await page.getByRole("link", { name: "API Keys" }).click();
  await expect(page).toHaveURL(`${SEVERAL}/p/personal/api-keys`);
  await expect(page).toHaveTitle("API keys · personal · Andersend");
  await page.reload();
  await expect(page.getByText("and_dev_••••••••")).toBeVisible();

  const skip = page.getByRole("link", { name: "Skip to content" });
  await skip.focus();
  await skip.press("Enter");
  await expect(page.getByRole("main")).toBeFocused();
  await expect(page).toHaveURL(`${SEVERAL}/p/personal/api-keys`);
});

test("changing project loads the other one's data only", async ({ page }) => {
  await page.goto(`${SEVERAL}/p/personal/api-keys`);
  await expect(page.getByText("and_dev_••••••••")).toBeVisible();
  await page.getByRole("combobox", { name: "Project" }).selectOption("other");
  await expect(page).toHaveURL(`${SEVERAL}/p/other/`);
  await expect(page.getByRole("combobox", { name: "Project" })).toHaveValue("other");
  await expect(page.getByRole("alert")).toContainText("Could not load dashboard statistics");
});

test("unsaved template changes can stop the change of project", async ({ page }) => {
  await page.goto(`${SEVERAL}/p/personal/templates`);
  await page.locator('a[href*="/p/personal/templates/tmpl_"]').first().click();
  await page.getByRole("textbox", { name: "Subject" }).fill("Unsaved");
  // Dismissing the browser's "leave site?" question means staying.
  const asked = page.waitForEvent("dialog").then((dialog) => dialog.dismiss());
  await page.getByRole("combobox", { name: "Project" }).selectOption("other");
  await asked;
  await expect(page.getByRole("combobox", { name: "Project" })).toHaveValue("personal");
  await expect(page.getByRole("textbox", { name: "Subject" })).toHaveValue("Unsaved");
});

for (const path of ["/", "/p/personal/emails/new"]) {
  test(`fits a phone and has no accessibility violations: ${path}`, async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(`${SEVERAL}${path}`);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBe(0);
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  });
}
