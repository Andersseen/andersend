import { Component } from "@angular/core";
import { AppSiteFooter } from "./shared/site-footer";
import { AppSiteHeader } from "./shared/site-header";
import { AppFinalCta } from "./sections/final-cta";
import { AppGuarantees } from "./sections/guarantees";
import { AppHero } from "./sections/hero";
import { AppHowItWorks } from "./sections/how-it-works";
import { AppLimits } from "./sections/limits";
import { AppSdk } from "./sections/sdk";
import { AppStatus } from "./sections/status";
import { AppTechStack } from "./sections/tech-stack";

@Component({
  selector: "app-root",
  imports: [
    AppSiteHeader,
    AppHero,
    AppGuarantees,
    AppHowItWorks,
    AppSdk,
    AppLimits,
    AppTechStack,
    AppStatus,
    AppFinalCta,
    AppSiteFooter,
  ],
  template: `
    <div class="min-h-screen bg-background text-foreground">
      <app-site-header />
      <main id="main" tabindex="-1" class="focus:outline-none">
        <app-hero />
        <app-guarantees />
        <app-how-it-works />
        <app-sdk />
        <app-limits />
        <app-tech-stack />
        <app-status />
        <app-final-cta />
      </main>
      <app-site-footer />
    </div>
  `,
})
export class App {}
