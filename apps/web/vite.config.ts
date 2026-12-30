import { readdirSync } from "node:fs";

import analog from "@analogjs/platform";
import { doqPrerenderRoutes } from "@doqs/analog";
import { doqDeterministicMarkdown } from "@doqs/analog/vite";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig, type Plugin } from "vite";

import { SITE_URL } from "./site";
import { doqPaths } from "./src/doq.paths";

const docsPages = readdirSync(new URL("./src/content/docs", import.meta.url))
  .filter((file) => file.endsWith(".md"))
  .map((file) => `${doqPaths.basePath}/${file.slice(0, -".md".length)}`)
  .sort();
const pages = ["/", doqPaths.basePath, ...docsPages];

/**
 * Builds the browser and server bundles one after the other. Analog starts both at once with shared
 * plugins, and the Angular plugin drops its compilation when the first one ends: a lazy chunk of the
 * other could then ship uncompiled and fail with "JIT compiler unavailable".
 */
function oneBuildAtATime(): Plugin {
  return {
    name: "andersend-one-build-at-a-time",
    buildApp(builder) {
      const build = builder.build.bind(builder);
      let queue: Promise<unknown> = Promise.resolve();
      builder.build = (environment) => {
        const run = queue.then(() => build(environment));
        queue = run.catch(() => undefined);
        return run;
      };
    },
  };
}

/** Tells search engines every page, with the address the site declares. */
function searchFiles(): Plugin {
  return {
    name: "andersend-search-files",
    generateBundle() {
      if (this.environment.name !== "client") return;
      const urls = pages.map((page) => `  <url><loc>${SITE_URL}${page}</loc></url>`);
      this.emitFile({
        type: "asset",
        fileName: "robots.txt",
        source: `User-agent: *\nAllow: /\n\nSitemap: ${SITE_URL}/sitemap.xml\n`,
      });
      this.emitFile({
        type: "asset",
        fileName: "sitemap.xml",
        source: `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>\n`,
      });
    },
  };
}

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
    // Static site: every page is rendered at build time, and no server is deployed.
    analog({
      ssr: true,
      static: true,
      content: { highlighter: "prism" },
      prerender: { routes: ["/", ...doqPrerenderRoutes(doqPaths)] },
      // /docs/sdk becomes docs/sdk.html, which Cloudflare Pages serves without adding a slash.
      nitro: { prerender: { autoSubfolderIndex: false } },
    }),
    doqDeterministicMarkdown(),
    tailwindcss(),
    searchFiles(),
    oneBuildAtATime(),
    {
      name: "andersend-site-url",
      transformIndexHtml: {
        order: "pre",
        handler: (html) => html.replaceAll("%SITE_URL%", SITE_URL),
      },
    },
  ],
}));
