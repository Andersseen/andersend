/** Browser behaviour of the dashboard against the real local API (development server). */
import { expect, test, type Page } from "@playwright/test";

const API = "http://localhost:8787";
const AUTH = { Authorization: "Bearer and_dev_local" };

test("starts signed in locally and shows statistics", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();
  await expect(page.getByText("Local development")).toBeVisible();
  await expect(page.getByText("Sent today")).toBeVisible();
  await expect(page.getByRole("link", { name: "Sign out" })).toHaveCount(0);
});

test("the browser never sends or stores an API key", async ({ page }) => {
  const seen: string[] = [];
  page.on("request", (request) => {
    seen.push(`${request.url()} ${JSON.stringify(request.headers())}`);
  });
  await page.goto("/api-keys");
  await expect(page.getByText("Active").first()).toBeVisible();
  expect(seen.join("\n")).not.toMatch(/and_dev_local|authorization/i);
  expect(seen.join("\n")).not.toContain(":8787");
  const stored = await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]));
  expect(stored).not.toContain("and_");
});

test("lists the key inventory with permissions and limits", async ({ page }) => {
  await page.goto("/api-keys");
  await expect(page.getByRole("heading", { name: "API keys" })).toBeVisible();
  await expect(page.getByText("and_dev_••••••••")).toBeVisible();
  await expect(page.getByRole("list", { name: "Permissions" }).first()).toBeVisible();
  await expect(page.getByText("Emails / hour").first()).toBeVisible();
});

test("shows a sensitive email without its content", async ({ page, request }) => {
  const sent = await request.post(`${API}/v1/emails`, {
    headers: AUTH,
    data: { to: ["s@example.com"], subject: "otp-e2e", text: "secret-e2e", sensitive: true },
  });
  const { id } = (await sent.json()) as { id: string };
  await page.goto(`/emails/${id}`);
  await expect(page.getByText("Content protected")).toBeVisible();
  await expect(page.locator("body")).not.toContainText("secret-e2e");
  await expect(page.locator("body")).not.toContainText("otp-e2e");
});

for (const { version, sent } of [
  { version: "Plain text", sent: { text: "only words" } },
  { version: "HTML", sent: { html: "<p>only markup</p>" } },
]) {
  test(`an email with ${version} only opens on it`, async ({ page, request }) => {
    const response = await request.post(`${API}/v1/emails`, {
      headers: AUTH,
      data: { to: ["s@example.com"], subject: `one version: ${version}`, ...sent },
    });
    const { id } = (await response.json()) as { id: string };
    await page.goto(`/emails/${id}`);
    await expect(page.getByRole("tab")).toHaveText([version]);
    const shown = "text" in sent ? page.locator("pre") : page.frameLocator("iframe").locator("p");
    await expect(shown).toHaveText(/^only (words|markup)$/);
  });
}

async function answer(page: Page, path: string, status: number, code: string) {
  await page.route(`**/bff${path}`, (route) =>
    route.fulfill({ status, json: { error: { code, message: code, requestId: "e2e" } } }),
  );
}

test("asks for sign-in when there is no session", async ({ page }) => {
  await answer(page, "/session", 401, "auth_required");
  await page.goto("/");
  await expect(page.getByRole("alert")).toContainText("Sign-in required");
  await expect(page.getByRole("alert")).toBeFocused();
  await expect(page.getByRole("button", { name: "Sign in again" })).toBeVisible();
});

test("shows the forbidden state", async ({ page }) => {
  await answer(page, "/session", 403, "forbidden_identity");
  await page.goto("/");
  await expect(page.getByRole("alert")).toContainText("Access denied");
});

test("takes private content down when the session expires", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("Sent today")).toBeVisible();
  await answer(page, "/v1/api-keys", 401, "auth_required");
  await page.getByRole("link", { name: "API Keys" }).click();
  await expect(page.getByRole("alert")).toContainText("Sign-in required");
  await expect(page.getByRole("heading", { name: "API keys" })).toHaveCount(0);
});

test("reports a connectivity failure and can retry", async ({ page }) => {
  await answer(page, "/v1/stats", 502, "upstream_unreachable");
  await page.goto("/");
  await expect(page.getByRole("alert")).toContainText("Could not load dashboard statistics");
  await page.unroute("**/bff/v1/stats");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("Sent today")).toBeVisible();
});

test("is navigable by keyboard", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("Sent today")).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to content" })).toBeFocused();
  await page.getByRole("link", { name: "API Keys" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "API keys" })).toBeVisible();
});
