/** The built documentation pages, served by Cloudflare Pages' local server as in production. */
import { gzipSync } from "node:zlib";

import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

import { SITE_URL } from "../apps/web/site";

const WEB = "http://localhost:4310";
const PAGES = [
  { path: "/docs", heading: "Andersend documentation" },
  { path: "/docs/quick-start", heading: "Quick start" },
  { path: "/docs/sdk", heading: "SDK" },
  { path: "/docs/api", heading: "HTTP API" },
];

for (const { path, heading } of PAGES) {
  test(`${path} is written before scripts run and names its own address`, async ({ request }) => {
    const response = await request.get(`${WEB}${path}`, { maxRedirects: 0 });
    expect(response.status()).toBe(200);
    const html = await response.text();
    expect(html).toMatch(new RegExp(`<h1[^>]*>\\s*${heading}\\s*</h1>`));
    expect(html).toContain(`<link rel="canonical" href="${SITE_URL}${path}"`);
    expect(html).toContain(`<meta property="og:url" content="${SITE_URL}${path}"`);
    expect(html).not.toContain('property="og:title"');
  });

  for (const [width, colorScheme] of [
    [360, "dark"],
    [1280, "light"],
  ] as const) {
    test(`${path} works at ${width}px, ${colorScheme}`, async ({ page }) => {
      const problems: string[] = [];
      page.on("pageerror", (error) => problems.push(error.message));
      page.on("console", (message) => {
        if (message.type() === "error") problems.push(message.text());
      });
      await page.setViewportSize({ width, height: 800 });
      await page.emulateMedia({ reducedMotion: "reduce", colorScheme });
      await page.goto(`${WEB}${path}`);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(heading);
      // The theme button only answers once the scripts have taken over the page.
      await page.getByRole("button", { name: /^Theme: system/ }).click();
      await expect(page.getByRole("button", { name: /^Theme: light/ })).toBeVisible();
      await page.getByRole("button", { name: /^Theme: light/ }).click();
      await page.getByRole("button", { name: /^Theme: dark/ }).click();
      await expect(page.getByRole("button", { name: /^Theme: system/ })).toBeVisible();
      await expect(page.locator("html")).toHaveClass(
        colorScheme === "dark" ? /dark/ : /^(?!.*dark)/,
      );
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(heading);

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);
      const { violations } = await new AxeBuilder({ page }).analyze();
      expect(
        violations.map(({ id, nodes }) => [id, ...nodes.map((node) => node.target.join(" "))]),
      ).toEqual([]);
      expect(problems).toEqual([]);
    });
  }
}

test("with reduced motion, a new theme reaches the text at once", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "light" });
  await page.goto(`${WEB}/docs/quick-start`);
  const [before, after, settled] = await page.locator("h1").evaluate(async (heading) => {
    const color = () => getComputedStyle(heading).color;
    const before = color();
    document.documentElement.classList.toggle("dark");
    const after = color();
    await new Promise((resolve) => setTimeout(resolve, 500));
    return [before, after, color()];
  });
  expect(settled).not.toBe(before);
  expect(after).toBe(settled);
});

test("the landing page leads to the documentation, and back to a section", async ({ page }) => {
  await page.goto(WEB);
  await page
    .getByRole("navigation", { name: "Primary" })
    .getByRole("link", { name: "Docs" })
    .click();
  await expect(page).toHaveURL(`${WEB}/docs`);
  await page.getByRole("main").getByRole("link", { name: "Quick start" }).first().click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Quick start");
  await page
    .getByRole("navigation", { name: "Primary" })
    .getByRole("link", { name: "Limits" })
    .click();
  await expect(page).toHaveURL(`${WEB}/#limits`);
  await expect(page.locator("#limits")).toBeInViewport();
});

test("robots.txt and the sitemap name every page", async ({ request }) => {
  const robots = await (await request.get(`${WEB}/robots.txt`)).text();
  expect(robots).toContain("User-agent: *");
  expect(robots).toContain(`Sitemap: ${SITE_URL}/sitemap.xml`);
  const sitemap = await (await request.get(`${WEB}/sitemap.xml`)).text();
  const listed = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(([, url]) => url);
  expect(listed.sort()).toEqual(
    ["/", ...PAGES.map(({ path }) => path)].map((path) => `${SITE_URL}${path}`).sort(),
  );
});

test("a visit to the landing page downloads none of the documentation", async ({ page }) => {
  const scripts: Promise<{ path: string; size: number }>[] = [];
  page.on("response", (response) => {
    const { pathname } = new URL(response.url());
    if (!pathname.endsWith(".js")) return;
    scripts.push(
      response.body().then((body) => ({ path: pathname, size: gzipSync(body).byteLength })),
    );
  });
  await page.goto(WEB, { waitUntil: "load" });
  const loaded = await Promise.all(scripts);
  expect(loaded.map(({ path }) => path).join(" ")).not.toMatch(/docs\.bootstrap|content|sdk|api/);
  // Two applications share Angular, so each new use of it in the documentation grows this a little.
  const total = loaded.reduce((sum, { size }) => sum + size, 0);
  expect(total).toBeLessThan(140_000);
});
