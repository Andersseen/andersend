/** The built landing page, served by Cloudflare Pages' local server as it is in production. */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

import { SITE_URL } from "../apps/web/site";

const WEB = "http://localhost:4310";

test("the page's HTML has its content before any script runs", async ({ request }) => {
  const response = await request.get(WEB);
  expect(response.status()).toBe(200);
  const html = await response.text();
  expect(html).toContain("Know what happened.");
  expect(html).toContain("Run the whole stack");
  expect(html).toContain(`<link rel="canonical" href="${SITE_URL}/"`);
  expect(html).toContain(`<meta property="og:url" content="${SITE_URL}/"`);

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

test("the documents link to the address the page declares", () => {
  for (const file of ["README.md", "STATE.md"]) {
    const text = readFileSync(join(__dirname, "..", file), "utf8");
    expect(text, file).toContain(SITE_URL);
  }
});

test("browsers keep hashed files for a year and always ask for the page", async ({ request }) => {
  const page = await request.get(WEB);
  expect(page.headers()["cache-control"]).not.toMatch(/immutable|max-age=[1-9]/);

  const assets = [...(await page.text()).matchAll(/(?:href|src)="(\/assets\/[^"]+)"/g)];
  expect(assets.length).toBeGreaterThanOrEqual(2);
  for (const [, path] of assets) {
    const asset = await request.get(`${WEB}${path}`);
    expect(asset.headers()["cache-control"], path).toBe("public, max-age=31536000, immutable");
  }

  // Not hashed: a new picture must not wait a year.
  const picture = await request.get(`${WEB}/og.png`);
  expect(picture.headers()["cache-control"]).not.toContain("immutable");
});

test("readers that only look for favicon.ico find one", async ({ request }) => {
  const icon = await request.get(`${WEB}/favicon.ico`);
  expect(icon.status()).toBe(200);
  // ICO signature: reserved 0, type 1.
  expect([...(await icon.body()).subarray(0, 4)]).toEqual([0, 0, 1, 0]);
});

test("the main button leads to the commands a visitor can run", async ({ page }) => {
  await page.goto(WEB);
  await page.getByRole("link", { name: "Run it on your laptop" }).click();
  await expect(page.getByText("pnpm setup:local")).toBeInViewport();
  await expect(page.getByText("Node.js 22 or newer and pnpm")).toBeVisible();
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

test("the trace is readable at every moment, and only its highlight moves", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto(WEB);
  const trace = page.getByRole("figure", { name: /^Trace of one send/ });
  const active = trace.locator("li[data-active]");
  const pause = trace.getByRole("button", { name: "Pause the trace animation" });
  await expect(pause).toBeVisible();

  const seen = new Set<string>();
  await expect(async () => {
    const lines = await trace.locator("li[data-line]").evaluateAll((items) =>
      items.map((item) => ({
        opacity: getComputedStyle(item).opacity,
        text: item.textContent!.trim(),
        active: item.hasAttribute("data-active"),
      })),
    );
    if (lines.length !== 9 || lines.some((line) => line.opacity !== "1" || !line.text)) {
      throw new Error(`Hidden line in the trace: ${JSON.stringify(lines)}`);
    }
    for (const line of lines) if (line.active) seen.add(line.text);
    expect(seen.size).toBeGreaterThanOrEqual(3);
  }).toPass({ intervals: [100], timeout: 15_000 });

  const { violations } = await new AxeBuilder({ page }).include("app-send-trace").analyze();
  expect(violations.map(({ id }) => id)).toEqual([]);
  await pause.click();
  await expect(active).toHaveCount(0);

  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(pause).toBeHidden();
  await expect(active).toHaveCount(0);
});

test("copies the commands without their comments, and says so", async ({ page }) => {
  await page.addInitScript(() => {
    const copied: string[] = [];
    Object.assign(window, { copied });
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: async (text: string) => void copied.push(text) },
    });
  });
  await page.goto(WEB);
  const start = page.locator("#start");
  await start.getByRole("button", { name: "Copy: Start everything" }).click();
  await expect(start.getByRole("status").first()).toHaveText("Copied");
  await start.getByRole("button", { name: "Copy: Send an email with that key" }).click();
  const [setup, send] = await page.evaluate(
    () => (window as unknown as { copied: string[] }).copied,
  );
  expect(setup).toBe(
    "git clone https://github.com/Andersseen/andersend.git\ncd andersend\npnpm setup:local\npnpm dev",
  );
  expect(send).toContain("curl http://localhost:8787/v1/emails \\\n");
  expect(send).toContain('"text":"It works."');
});

test("says so when the browser does not allow copying", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: () => Promise.reject(new Error("denied")) },
    });
  });
  await page.goto(WEB);
  await page.getByRole("button", { name: "Copy: Start everything" }).click();
  await expect(page.getByText("Could not copy. Select the text instead.")).toBeVisible();
});

test("the documented request is accepted by the local API", async ({ page, request }) => {
  await page.goto(WEB);
  const code = await page.getByRole("region", { name: "Send an email with that key" }).innerText();
  const body = JSON.parse(/-d '(.+)'/s.exec(code)![1]!) as unknown;
  const response = await request.post(/https?:\S+/.exec(code)![0], {
    headers: { Authorization: "Bearer and_dev_local", "Content-Type": "application/json" },
    data: body,
  });
  expect(response.status()).toBe(202);
});

test("menu links and section numbers follow the page", async ({ page }) => {
  await page.goto(WEB);
  const links = await page
    .getByRole("navigation", { name: "Primary" })
    .getByRole("link")
    .evaluateAll((items) => items.map((item) => item.getAttribute("href")!));
  const tops = await page.evaluate(
    (ids) => ids.map((id) => document.querySelector(id)!.getBoundingClientRect().top),
    links,
  );
  expect(links).toEqual(["#sdk", "#dashboard", "#guarantees", "#limits", "#status"]);
  expect(tops).toEqual([...tops].sort((a, b) => a - b));
  const numbers = await page
    .locator("app-section-heading p:first-child > span:first-child")
    .allInnerTexts();
  expect(numbers).toEqual(["01", "02", "03", "04", "05"]);
});

test("shows one dashboard picture, for the theme and the screen", async ({ page }) => {
  const requested: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/dashboard/")) requested.push(new URL(r.url()).pathname);
  });
  await page.setViewportSize({ width: 360, height: 800 });
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" });
  await page.goto(WEB);
  const picture = page.locator("#dashboard img").filter({ visible: true });
  await expect(picture).toHaveCount(1);
  await expect(picture).toHaveAttribute("alt", /queued, processing, sent/);
  await picture.scrollIntoViewIfNeeded();
  await expect
    .poll(() => picture.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth))
    .toBeGreaterThan(0);
  expect(requested).toEqual(["/dashboard/email-narrow-dark.webp"]);
});

test("no command is cut on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto(WEB);
  for (const code of await page.locator("#start pre").all()) {
    expect(await code.evaluate((pre) => pre.scrollWidth - pre.clientWidth)).toBeLessThanOrEqual(0);
  }
});

test("the page claims only what works today", async ({ page }) => {
  await page.goto(WEB);
  const main = page.getByRole("main");
  await expect(main).toContainText("accepted it, refused it or left it in doubt");
  await expect(main).toContainText("run on your own Cloudflare account");
  await expect(main).not.toContainText(/every outcome is recorded|has not been verified/i);
  for (const name of ["Works today", "Not yet", "Not planned"]) {
    await expect(main.getByRole("heading", { name, exact: true })).toBeVisible();
  }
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
