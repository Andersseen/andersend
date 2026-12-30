import { ChangeDetectionStrategy, Component, inject } from "@angular/core";
import { RouterOutlet } from "@angular/router";

import { AppSiteFooter } from "../app/shared/site-footer";
import { AppSiteHeader } from "../app/shared/site-header";
import { ShareTags } from "./share-tags";

@Component({
  selector: "app-root",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterOutlet, AppSiteHeader, AppSiteFooter],
  template: `
    <div class="min-h-screen bg-background text-foreground">
      <app-site-header home="/" />
      <div id="main" tabindex="-1" class="min-h-[80vh] focus:outline-none"><router-outlet /></div>
      <app-site-footer />
    </div>
  `,
})
export class DocsApp {
  constructor() {
    inject(ShareTags);
  }
}
