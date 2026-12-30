import { bootstrapApplication } from "@angular/platform-browser";

import { DocsApp } from "./docs-app";
import { docsConfig } from "./docs.config";

export function startDocs() {
  return bootstrapApplication(DocsApp, docsConfig);
}
