/// <reference types="vitest" />

import analog from "@analogjs/platform";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";
import { dashboardBffDev } from "./dev/bff-plugin";

export default defineConfig(() => ({
  build: {
    target: ["es2022"],
  },
  resolve: {
    mainFields: ["module"],
  },
  // Analog inlines the whole `import.meta.env` object. The browser needs no settings of ours, so
  // only Analog's own prefix is exposed: a stray `VITE_*` secret in `.env` or CI cannot be bundled.
  envPrefix: ["VITE_ANALOG_"],
  server: {
    port: 5173,
  },
  // Pages load lazily, so Vite only met their dependencies on the first visit, and then reloaded the
  // page under the user: the click that opened it was lost. Scanning them at startup avoids that.
  optimizeDeps: {
    entries: ["index.html", "src/**/*.ts", "!src/**/*.spec.ts", "!src/test-setup.ts"],
  },
  plugins: [dashboardBffDev(), analog({ ssr: false }), tailwindcss()],
  test: {
    globals: true,
    environment: "jsdom",
    setupFiles: ["src/test-setup.ts"],
    include: ["**/*.spec.ts"],
    reporters: ["default"],
  },
}));
