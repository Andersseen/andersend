import { defineConfig, devices } from "@playwright/test";

const DASHBOARD_URL = "http://localhost:5173";
const API_HEALTH_URL = "http://localhost:8787/health";

/** The built dashboard Worker under `wrangler dev`, with explicit variables only. */
const worker = (port: number, vars: Record<string, string>) => ({
  command: [
    "pnpm --filter @andersseen/dashboard exec wrangler dev --ip 127.0.0.1",
    `--port ${port} --inspector-port ${port + 1000}`,
    ...Object.entries(vars).map(([name, value]) => `--var ${name}:${value}`),
  ].join(" "),
  cwd: "..",
  port,
  timeout: 120_000,
  reuseExistingServer: !process.env.CI,
});

export default defineConfig({
  fullyParallel: false,
  workers: 1,
  // A test that needs a second try has a cause to find.
  retries: 0,
  reporter: "list",
  use: {
    baseURL: DASHBOARD_URL,
    trace: "retain-on-failure",
  },
  webServer: [
    {
      command: "pnpm --filter @andersseen/api dev",
      cwd: "..",
      url: API_HEALTH_URL,
      timeout: 60_000,
      reuseExistingServer: !process.env.CI,
    },
    {
      command: "pnpm --filter @andersseen/dashboard dev",
      cwd: "..",
      url: DASHBOARD_URL,
      timeout: 60_000,
      reuseExistingServer: !process.env.CI,
    },
    {
      // Also needs `pnpm build`: it serves the built landing page.
      command: "pnpm --filter @andersseen/web exec wrangler pages dev --ip 127.0.0.1 --port 4310",
      cwd: "..",
      port: 4310,
      timeout: 120_000,
      reuseExistingServer: !process.env.CI,
    },
    // Both need `pnpm build` first: they serve the built assets.
    worker(8788, {
      DASHBOARD_AUTH_MODE: "local",
      ANDERSEND_API_URL: "http://localhost:8787",
      ANDERSEND_API_KEY: "and_dev_local",
    }),
    // Two projects; the local API refuses the second one's key.
    worker(8790, {
      DASHBOARD_AUTH_MODE: "local",
      ANDERSEND_API_URL: "http://localhost:8787",
      ANDERSEND_API_KEYS: "personal=and_dev_local,other=and_dev_unknown",
    }),
    worker(8789, { DASHBOARD_AUTH_MODE: "access" }),
  ],
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "firefox", use: { ...devices["Desktop Firefox"] } },
    { name: "webkit", use: { ...devices["Desktop Safari"] } },
  ],
});
