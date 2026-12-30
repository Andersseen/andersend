import analog from "@analogjs/platform";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

import { SITE_URL } from "./site";

export default defineConfig(() => ({
  build: {
    target: ["es2022"],
  },
  resolve: {
    mainFields: ["module"],
  },
  server: {
    port: 4200,
  },
  // Analog builds the server bundle as if it were the browser's, so Angular would run browser-only
  // work such as `afterNextRender` while writing the HTML.
  environments: { ssr: { define: { ngServerMode: "true" } } },
  plugins: [
    // Static site: the page is rendered at build time, and no server is deployed.
    analog({ ssr: true, static: true, prerender: { routes: ["/"] } }),
    tailwindcss(),
    {
      name: "andersend-site-url",
      transformIndexHtml: {
        order: "pre",
        handler: (html) => html.replaceAll("%SITE_URL%", SITE_URL),
      },
    },
  ],
}));
