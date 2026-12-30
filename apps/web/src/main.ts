import { bootstrapApplication } from "@angular/platform-browser";

import { App } from "./app/app";
import { appConfig } from "./app/app.config";
import { doqPaths } from "./doq.paths";

/**
 * The landing page and the documentation are two applications in one build, so the landing page
 * never downloads the router or the documentation. Links between them are ordinary page loads.
 */
const { pathname } = window.location;
const started =
  pathname === doqPaths.basePath || pathname.startsWith(`${doqPaths.basePath}/`)
    ? import("./docs/docs.bootstrap").then(({ startDocs }) => startDocs())
    : bootstrapApplication(App, appConfig);

started.catch((error: unknown) => {
  console.error("Failed to bootstrap Andersend web", error);
});
