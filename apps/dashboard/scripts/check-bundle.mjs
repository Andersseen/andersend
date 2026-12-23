// Fails when the browser bundle contains anything that looks like a server-side credential.
/* global console, process */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";

const dir = path.resolve(import.meta.dirname, "../dist/client");
if (!existsSync(dir)) {
  console.error("dist/client is missing: build the dashboard first.");
  process.exit(1);
}

const forbidden = [
  ["development key", /and_dev_local/],
  ["API key", /and_[a-z0-9]{8}_[A-Za-z0-9_-]{20,}/],
  ["server setting name", /ANDERSEND_API_KEY|ACCESS_OWNER_EMAILS|ACCESS_AUD\b/],
  ["authorization header", /["'`]Bearer /],
];

const files = readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile());
let failed = false;
for (const file of files) {
  const full = path.join(file.parentPath, file.name);
  const text = readFileSync(full, "utf8");
  for (const [label, pattern] of forbidden) {
    if (pattern.test(text)) {
      console.error(`${label} found in ${path.relative(dir, full)}`);
      failed = true;
    }
  }
}
if (failed) process.exit(1);
console.log(`No credentials in ${files.length} browser files.`);
