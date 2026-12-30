// Takes the dashboard pictures of the landing page, with made-up data. Needs `pnpm dev` running:
//   node apps/web/scripts/capture-dashboard.mjs
/* global process, Image, document, fetch, Buffer, console */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";

const OUT = path.resolve(import.meta.dirname, "../public/dashboard");

const accepted = await fetch("http://localhost:8787/v1/emails", {
  method: "POST",
  headers: {
    Authorization: "Bearer and_dev_local",
    "Content-Type": "application/json",
    "Idempotency-Key": `verify:${Date.now()}`,
  },
  body: JSON.stringify({
    from: "Acme <no-reply@example.com>",
    to: ["ana@example.com"],
    template: "email-verification",
    variables: {
      name: "Ana",
      projectName: "Acme",
      verificationUrl: "https://example.com/verify/7f3a",
      expiresInMinutes: 30,
    },
  }),
});
if (!accepted.ok) throw new Error(`The local API answered ${accepted.status}`);
const { id } = await accepted.json();

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  // In a process of its own, the preview's sandboxed frame is painted only in part at 2x.
  args: ["--disable-features=IsolateSandboxedIframes"],
});

/** Playwright writes no WebP; the browser itself can. */
async function toWebp(png) {
  const page = await browser.newPage();
  const base64 = await page.evaluate(
    async (source) => {
      const image = new Image();
      image.src = source;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      canvas.getContext("2d").drawImage(image, 0, 0);
      return canvas.toDataURL("image/webp", 0.86).split(",")[1];
    },
    `data:image/png;base64,${png.toString("base64")}`,
  );
  await page.close();
  return Buffer.from(base64, "base64");
}

const SIZES = {
  wide: { width: 1180, height: 1200 },
  // Only the timeline: the whole page would be unreadable on a phone.
  narrow: { width: 392, height: 2000 },
};

mkdirSync(OUT, { recursive: true });
for (const colorScheme of ["light", "dark"]) {
  for (const [name, viewport] of Object.entries(SIZES)) {
    const context = await browser.newContext({
      viewport,
      colorScheme,
      deviceScaleFactor: 2,
      reducedMotion: "reduce",
      timezoneId: "UTC",
    });
    const page = await context.newPage();
    // The local provider simulates delivery. In production an email stops at `sent`: show that.
    await page.route("**/bff/v1/emails/**", async (route) => {
      const response = await route.fetch();
      const body = (await response.text()).replaceAll('"delivered"', '"sent"');
      await route.fulfill({ response, body });
    });
    await page.goto(`http://localhost:5173/emails/${id}`);
    await page.locator("main li").filter({ hasText: "sent" }).waitFor();
    await page.frameLocator("iframe").getByText("Confirm this is your").waitFor();
    await page.addStyleTag({ content: "header, aside { visibility: hidden }" });

    const target =
      name === "wide"
        ? page.locator("app-email-details-page > div")
        : page.locator("volt-card").filter({ hasText: "Event timeline" });
    const box = await target.boundingBox();
    const margin = name === "wide" ? 28 : 16;
    const png = await page.screenshot({
      clip: {
        x: box.x - margin,
        y: box.y - margin,
        width: box.width + 2 * margin,
        height: box.height + 2 * margin,
      },
    });
    const webp = await toWebp(png);
    writeFileSync(path.join(OUT, `email-${name}-${colorScheme}.webp`), webp);
    const size = `${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`;
    console.log(`email-${name}-${colorScheme}.webp`, size, `${Math.round(webp.length / 1024)} KB`);
    await context.close();
  }
}
await browser.close();
