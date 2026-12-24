import { bootstrapApplication, type BootstrapContext } from "@angular/platform-browser";
import { renderApplication } from "@angular/platform-server";
import { App } from "./app/app";
import { config } from "./app/app.config.server";

const bootstrap = (context: BootstrapContext) => bootstrapApplication(App, config, context);

/** Called by Analog at build time to write the page's HTML. */
export default function render(url: string, document: string): Promise<string> {
  return renderApplication(bootstrap, { document, url });
}
