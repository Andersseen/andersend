import "@angular/platform-server/init";

import { bootstrapApplication, type BootstrapContext } from "@angular/platform-browser";
import { provideServerRendering, renderApplication } from "@angular/platform-server";
import { mergeApplicationConfig } from "@angular/core";

import { App } from "./app/app";
import { config } from "./app/app.config.server";
import { DocsApp } from "./docs/docs-app";
import { docsConfig } from "./docs/docs.config";
import { doqPaths } from "./doq.paths";

const docsServerConfig = mergeApplicationConfig(docsConfig, {
  providers: [provideServerRendering()],
});

/** Called by Analog at build time to write each page's HTML. */
export default function render(url: string, document: string): Promise<string> {
  const docs = url === doqPaths.basePath || url.startsWith(`${doqPaths.basePath}/`);
  return renderApplication(
    (context: BootstrapContext) =>
      docs
        ? bootstrapApplication(DocsApp, docsServerConfig, context)
        : bootstrapApplication(App, config, context),
    { document, url },
  );
}
