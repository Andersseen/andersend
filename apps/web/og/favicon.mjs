/**
 * Writes public/favicon.ico from public/favicon.svg: `node og/favicon.mjs` from apps/web (needs a
 * Playwright browser). An ICO file is a small index followed by one PNG per size.
 */
import { readFileSync, writeFileSync } from "node:fs";

import { chromium } from "@playwright/test";

const SIZES = [16, 32, 48];
const publicFile = (name) => new URL(`../public/${name}`, import.meta.url);

const browser = await chromium.launch(
  process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {},
);
const page = await browser.newPage();
const svg = readFileSync(publicFile("favicon.svg"), "utf8");
const images = [];
for (const size of SIZES) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<style>body{margin:0}svg{display:block;width:100vw}</style>${svg}`);
  images.push(await page.screenshot({ omitBackground: true }));
}
await browser.close();

const index = Buffer.alloc(6 + 16 * images.length);
index.writeUInt16LE(1, 2); // Type: icon.
index.writeUInt16LE(images.length, 4);
let offset = index.length;
images.forEach((image, i) => {
  const entry = 6 + 16 * i;
  index.writeUInt8(SIZES[i], entry); // Width.
  index.writeUInt8(SIZES[i], entry + 1); // Height.
  index.writeUInt16LE(1, entry + 4); // Color planes.
  index.writeUInt16LE(32, entry + 6); // Bits per pixel.
  index.writeUInt32LE(image.length, entry + 8);
  index.writeUInt32LE(offset, entry + 12);
  offset += image.length;
});
writeFileSync(publicFile("favicon.ico"), Buffer.concat([index, ...images]));
