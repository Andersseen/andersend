/** The built dashboard Worker in workerd: local mode on 8788, unconfigured on 8789. */
import { expect, test } from "@playwright/test";

const LOCAL = "http://localhost:8788";
const CLOSED = "http://localhost:8789";

test("an unconfigured Worker serves nothing", async ({ request }) => {
  for (const path of ["/", "/api-keys", "/favicon.svg", "/bff/session", "/bff/v1/stats"]) {
    const response = await request.get(`${CLOSED}${path}`);
    expect(response.status(), path).toBe(503);
    expect(await response.text()).not.toContain("app-root");
  }
});

test("the built app works through the Worker", async ({ page }) => {
  await page.goto(`${LOCAL}/api-keys`);
  await expect(page.getByRole("heading", { name: "API keys" })).toBeVisible();
  await expect(page.getByText("and_dev_••••••••")).toBeVisible();
});

test("the Worker enforces the allow-list and CSRF rules", async ({ request }) => {
  const stats = await request.get(`${LOCAL}/bff/v1/stats`);
  expect(stats.status()).toBe(200);
  expect(stats.headers()["cache-control"]).toBe("private, no-store");
  expect((await request.get(`${LOCAL}/bff/v1/dev/reset`)).status()).toBe(404);
  expect((await request.delete(`${LOCAL}/bff/v1/templates/tpl_1`)).status()).toBe(405);
  const crossOrigin = await request.post(`${LOCAL}/bff/v1/emails`, {
    headers: { Origin: "https://evil.example.com", "X-Andersend-Dashboard": "1" },
    data: { to: ["a@example.com"], subject: "x", text: "x" },
  });
  expect(crossOrigin.status()).toBe(403);
});

test("a page file that no longer exists is missing, and is not kept", async ({ request }) => {
  const response = await request.get(`${LOCAL}/assets/index.page-old.js`);
  expect(response.status()).toBe(404);
  expect(response.headers()["cache-control"]).toBe("private, no-store");
});

test("a tab left open during a deployment still opens the next page", async ({ page }) => {
  await page.goto(`${LOCAL}/`);
  await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();
  // A deployment renames the files. From now on the old names are missing, and what the server sends
  // uses new ones: Safari remembers a file that failed, so the same name would not do.
  let documents = 0;
  const log: string[] = [];
  page.on("console", (message) => log.push(`console ${message.type()}: ${message.text()}`));
  page.on("response", (response) => log.push(`${response.status()} ${response.url()}`));
  await page.route(/\/api-keys$|\.(js|css)$/, async (route) => {
    const request = route.request();
    if (request.resourceType() === "document") documents += 1;
    const url = request.url();
    if (documents === 0) return route.continue({ url: url.replace(/\.(js|css)$/, "-old.$1") });
    const response = await route.fetch({ url: url.replace("-new.", ".") });
    const body = (await response.text()).replace(/(-[\w-]{8})\.(js|css)\b/g, "$1-new.$2");
    return route.fulfill({ response, body });
  });
  await page.getByRole("link", { name: "API Keys" }).click();
  await expect(page).toHaveURL(`${LOCAL}/api-keys`);
  const opened = await page
    .getByRole("heading", { name: "API keys" })
    .waitFor({ timeout: 5000 })
    .then(
      () => true,
      () => false,
    );
  expect(opened, log.join("\n")).toBe(true);
  expect(documents).toBe(1);
});

test("files that never load do not reload the page forever", async ({ page }) => {
  await page.goto(`${LOCAL}/`);
  await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();
  let documents = 0;
  await page.route("**/*", (route) => {
    if (route.request().resourceType() === "document") documents += 1;
    return /assets\/api-keys/.test(route.request().url())
      ? route.fulfill({ status: 404 })
      : route.continue();
  });
  await page.getByRole("link", { name: "API Keys" }).click();
  await expect.poll(() => documents).toBe(1);
  await page.waitForTimeout(1500);
  expect(documents).toBe(1);
});
