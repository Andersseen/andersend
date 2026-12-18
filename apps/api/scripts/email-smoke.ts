/**
 * Repeatable email smoke test.
 *
 *   ANDERSEND_API_KEY=... pnpm email:smoke --to you@example.com                 # local API (mock)
 *   ANDERSEND_API_KEY=... pnpm email:smoke --api-url https://api.mail.andersseen.dev \
 *       --to you@example.com --allow-production-send                            # REAL email
 *
 * Options: --api-url, --to (required), --from, --timeout <seconds, default 60>,
 * --interval <ms, default 2000>, --idempotency-key, --allow-production-send.
 * The key is read only from ANDERSEND_API_KEY. Exit codes: see EXIT in scripts/lib/smoke.ts.
 */
import { randomUUID } from "node:crypto";
import { parseArgs } from "node:util";
import { EXIT, buildConfig, runSmoke } from "./lib/smoke";

const args = process.argv.slice(2).filter((arg) => arg !== "--");
const { values } = parseArgs({
  args,
  options: {
    "api-url": { type: "string" },
    to: { type: "string" },
    from: { type: "string" },
    timeout: { type: "string" },
    interval: { type: "string" },
    "idempotency-key": { type: "string" },
    "allow-production-send": { type: "boolean", default: false },
  },
});

const { config, errors } = buildConfig(values, process.env);
if (!config) {
  for (const error of errors) console.error(`error: ${error}`);
  process.exit(EXIT.usage);
}

runSmoke(config, {
  fetch,
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now: () => Date.now(),
  log: (line) => console.log(line),
  randomId: () => randomUUID().slice(0, 8),
}).then(
  (code) => process.exit(code),
  () => {
    // Deliberately no error details: they could include request data.
    console.error("error: smoke test crashed unexpectedly");
    process.exit(EXIT.unexpected);
  },
);
