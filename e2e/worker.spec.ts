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
