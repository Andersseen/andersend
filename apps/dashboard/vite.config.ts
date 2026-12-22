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
  plugins: [dashboardBffDev(), analog({ ssr: false }), tailwindcss()],
  test: {
    globals: true,
    environment: "jsdom",
    setupFiles: ["src/test-setup.ts"],
    include: ["**/*.spec.ts"],
    reporters: ["default"],
  },
}));
