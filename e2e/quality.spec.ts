/** Layout and accessibility checks on every dashboard page, at a phone and a laptop width. */
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const API = "http://localhost:8787";
const AUTH = { Authorization: "Bearer and_dev_local" };

const WIDTHS = [360, 1280];

/** A template made of blocks. */
let builtTemplate: string;
/** Every route, with the text that says its data has arrived. */
let pages: Array<{ name: string; path: string; ready: string | RegExp }>;

test.beforeAll(async ({ request }) => {
  // Long values are what breaks a layout: a long subject, address and message id.
  const sent = await request.post(`${API}/v1/emails`, {
    headers: AUTH,
    data: {
      to: [`${"long-recipient-".repeat(3)}@a-rather-long-domain-name.example.com`],
      subject: `Layout check with a subject that is much longer than the column ${"word ".repeat(12)}`,
      // A readable color: Firefox lets axe into the preview, where it measures the email itself.
      html: `<p style="color:#060">${"unbroken".repeat(40)}</p>`,
    },
  });
  expect(sent.status()).toBe(202);
  const { id } = (await sent.json()) as { id: string };
  const list = await request.get(`${API}/v1/templates`, { headers: AUTH });
  const { data } = (await list.json()) as { data: Array<{ id: string; design: unknown }> };
  const template = data.find(({ design }) => !design);
  const block = (type: string, more: object) => ({ type, ...more });
  const built = await request.post(`${API}/v1/templates`, {
    headers: AUTH,
    data: {
      name: `Layout check of a template with a long name ${Date.now()}`,
      slug: `layout-${Date.now()}`,
      subject: "Blocks",
      design: {
        version: 1,
        theme: {},
        blocks: [
          block("columns", {
            left: block("text", {
              text: `Hi {{a_rather_long_variable_name}} ${"long ".repeat(30)}`,
            }),
            right: block("button", { label: "Open", url: "https://example.com" }),
          }),
        ],
      },
    },
  });
  expect(built.status()).toBe(201);
  builtTemplate = ((await built.json()) as { id: string }).id;
  pages = [
    { name: "overview", path: "/", ready: "Recent emails" },
    { name: "emails", path: "/emails", ready: /Page 1 of/ },
    { name: "send email", path: "/emails/new", ready: "Preview" },
    { name: "email details", path: `/emails/${id}`, ready: "Event timeline" },
    { name: "templates", path: "/templates", ready: /Variables:/ },
    { name: "template editor", path: `/templates/${template!.id}`, ready: "Preview" },
    { name: "new template", path: "/templates/new", ready: "Made with" },
    { name: "block editor", path: `/templates/${builtTemplate}`, ready: "Whole email" },
    { name: "API keys", path: "/api-keys", ready: "Emails / hour" },
    { name: "settings", path: "/settings", ready: "Settings" },
  ];
});

/** Entrance animations fade content in, and axe measures the contrast of what is painted. */
async function open(page: Page, path: string, ready: string | RegExp) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(path);
  await expect(page.locator("main").getByText(ready).first()).toBeVisible();
}

/** Every status has its own color, and local data never holds all of them. */
async function showEveryStatus(page: Page) {
  await page.route("**/bff/v1/emails?*", async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as { data: Array<{ status: string }> };
    const statuses = ["queued", "processing", "sent", "delivered", "failed", "delivery_unknown"];
    body.data.forEach((email, index) => (email.status = statuses[index % statuses.length]!));
    await route.fulfill({ response, json: body });
  });
}

test("every email shows its status on a phone without scrolling the table", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await showEveryStatus(page);
  await open(page, "/emails", /Page 1 of/);
  const edges = await page
    .locator("main app-status-badge")
    .evaluateAll((badges) => badges.map((badge) => badge.getBoundingClientRect()));
  expect(edges.length).toBeGreaterThan(5);
  for (const { left, right } of edges) {
    expect(left).toBeGreaterThanOrEqual(0);
    expect(right).toBeLessThanOrEqual(360);
  }
});

test("every page has its own title", async ({ page }) => {
  const titles = new Set<string>();
  for (const { path, ready } of pages) {
    await open(page, path, ready);
    await expect(page).toHaveTitle(/^.+ · Andersend$/);
    titles.add(await page.title());
  }
  // Both templates open in the same page.
  expect(titles.size).toBe(pages.length - 1);
});

for (const width of WIDTHS) {
  test(`no page scrolls sideways at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    for (const { name, path, ready } of pages) {
      await open(page, path, ready);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect.soft(overflow, `${name} overflows`).toBeLessThanOrEqual(0);
    }
  });

  // The other color scheme has its own colors, so its contrast is measured too.
  const colorScheme = width === 360 ? "dark" : "light";
  test(`no accessibility violations at ${width}px, ${colorScheme}`, async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width, height: 800 });
    await page.addInitScript(
      (theme) => localStorage.setItem("andersend-theme", theme),
      colorScheme,
    );
    await showEveryStatus(page);
    for (const { name, path, ready } of pages) {
      await open(page, path, ready);
      if (path === "/emails/new") {
        await page.getByRole("combobox", { name: "Template" }).selectOption({ index: 1 });
        await expect(page.getByRole("group", { name: "Variables" })).toBeVisible();
      }
      if (path === `/templates/${builtTemplate}`) {
        await page.getByRole("button", { name: /^Two columns/, expanded: false }).click();
        await expect(page.getByRole("group", { name: "Right column" })).toBeVisible();
      }
      const { violations } = await new AxeBuilder({ page }).analyze();
      const found = violations.map((violation) => ({
        rule: violation.id,
        elements: violation.nodes.map((node) => ({
          target: node.target.join(" "),
          reason: node.any[0]?.message ?? node.all[0]?.message ?? node.none[0]?.message,
        })),
      }));
      expect.soft(found, name).toEqual([]);
    }
  });
}
