/** The built landing page, served by Cloudflare Pages' local server as it is in production. */
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const WEB = "http://localhost:4310";

test("the page's HTML has its content before any script runs", async ({ request }) => {
  const response = await request.get(WEB);
  expect(response.status()).toBe(200);
  const html = await response.text();
  expect(html).toContain("Know what happened.");
  expect(html).toContain("Run the whole stack");
  expect(html).toMatch(/<link rel="canonical" href="https:\/\/[^"]+"/);

  const image = /property="og:image" content="https:\/\/[^/]+(\/[^"]+)"/.exec(html)?.[1];
  const picture = await request.get(`${WEB}${image}`);
  expect(picture.status()).toBe(200);
  expect(picture.headers()["content-type"]).toBe("image/png");
});

test("an unknown address answers 404 and robots.txt exists", async ({ request }) => {
  const missing = await request.get(`${WEB}/no-such-page`);
  expect(missing.status()).toBe(404);
  expect(await missing.text()).toContain("Nothing at this address.");
  const robots = await request.get(`${WEB}/robots.txt`);
  expect(robots.status()).toBe(200);
  expect(await robots.text()).toContain("User-agent: *");
});

test("the main button leads to the commands a visitor can run", async ({ page }) => {
  await page.goto(WEB);
  await page.getByRole("link", { name: "Run it on your laptop" }).click();
  await expect(page.getByText("pnpm setup:local")).toBeInViewport();
});

test("scripts take over the page without redrawing it or failing", async ({ page }) => {
  const problems: string[] = [];
  page.on("pageerror", (error) => problems.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") problems.push(message.text());
  });
  await page.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => {
      document.querySelector("h1")!.dataset["fromHtml"] = "yes";
    });
  });
  await page.goto(WEB);
  const theme = page.getByRole("button", { name: /^Theme: system/ });
  await theme.click();
  await expect(page.getByRole("button", { name: /^Theme: light/ })).toBeVisible();
  await expect(page.locator("h1")).toHaveAttribute("data-from-html", "yes");
  expect(problems).toEqual([]);
});

for (const [width, colorScheme] of [
  [360, "dark"],
  [1280, "light"],
] as const) {
  test(`fits and has no accessibility violations at ${width}px, ${colorScheme}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.emulateMedia({ reducedMotion: "reduce", colorScheme });
    await page.goto(WEB);
    await expect(page.locator("html")).toHaveClass(colorScheme === "dark" ? /dark/ : /^(?!.*dark)/);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
    const { violations } = await new AxeBuilder({ page }).analyze();
    expect(
      violations.map(({ id, nodes }) => [id, ...nodes.map((node) => node.target.join(" "))]),
    ).toEqual([]);
  });
}
