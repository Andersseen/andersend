import { provideContent, withMarkdownRenderer } from "@analogjs/content";
import { provideFileRouter, withExtraRoutes } from "@analogjs/router";
import type { ApplicationConfig } from "@angular/core";
import { defineDoqConfig, doqRoutes, provideDoq } from "@doqs/analog";

import { appConfig } from "../app/app.config";
import { doqPaths } from "../doq.paths";

const doqConfig = defineDoqConfig({
  ...doqPaths,
  presentation: {
    documentationLabel: "Docs",
    indexTitle: "Andersend documentation",
    indexDescription:
      "Run it, send your first email, and call it from your application with the SDK or plain HTTP.",
    pageTitleSuffix: "Andersend",
  },
});

export const docsConfig: ApplicationConfig = {
  providers: [
    ...appConfig.providers,
    provideFileRouter(withExtraRoutes(doqRoutes(doqConfig))),
    provideContent(withMarkdownRenderer()),
    provideDoq(doqConfig),
  ],
};
