/** Renders the share image: `node og/render.mjs` from apps/web (needs a Playwright browser). */
import { chromium } from "@playwright/test";

const browser = await chromium.launch(
  process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {},
);
const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
await page.goto(new URL("./og.html", import.meta.url).href);
await page.evaluate(() => document.fonts.ready);
await page.screenshot({ path: new URL("../public/og.png", import.meta.url).pathname });
await browser.close();
